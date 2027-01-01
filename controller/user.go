package controller

import (
	"errors"
	"fmt"
	"net/http"
	"net/url"
	"regexp"
	"slices"
	"strconv"
	"strings"
	"sync"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/i18n"
	"github.com/QuantumNous/new-api/logger"
	"github.com/QuantumNous/new-api/middleware"
	"github.com/QuantumNous/new-api/model"
	"github.com/QuantumNous/new-api/oauth"
	perfmetrics "github.com/QuantumNous/new-api/pkg/perf_metrics"
	"github.com/QuantumNous/new-api/relaykit/dto"
	"github.com/QuantumNous/new-api/service"
	"github.com/QuantumNous/new-api/service/authz"
	"github.com/QuantumNous/new-api/setting"
	"github.com/QuantumNous/new-api/setting/operation_setting"

	"github.com/QuantumNous/new-api/constant"

	"github.com/gin-gonic/gin"
	"gorm.io/gorm"
)

type LoginRequest struct {
	Username          string `json:"username"`
	Password          string `json:"password"`
	PasswordEncrypted string `json:"password_encrypted"`
	EncryptionKeyID   string `json:"encryption_key_id"`
}

func GetPasswordEncryptionKey(c *gin.Context) {
	if !common.PasswordLoginEncryptionEnabled {
		common.ApiSuccess(c, gin.H{"enabled": false})
		return
	}
	keyID, publicKey := common.PasswordEncryptionPublicKey()
	if keyID == "" || publicKey == "" {
		common.ApiErrorT(c, "Database error, please contact the administrator")
		return
	}
	common.ApiSuccess(c, gin.H{
		"enabled":    true,
		"kid":        keyID,
		"public_key": publicKey,
	})
}

func Login(c *gin.Context) {
	if !common.PasswordLoginEnabled {
		common.ApiErrorT(c, "Password login has been disabled by administrator")
		return
	}
	var loginRequest LoginRequest
	err := common.DecodeJson(c.Request.Body, &loginRequest)
	if err != nil {
		common.ApiErrorT(c, "Invalid parameters")
		return
	}
	username := loginRequest.Username
	password := loginRequest.Password
	if common.PasswordLoginEncryptionEnabled {
		if loginRequest.PasswordEncrypted == "" || loginRequest.EncryptionKeyID == "" {
			common.ApiErrorT(c, "Invalid parameters")
			return
		}
		password, err = common.DecryptPassword(loginRequest.PasswordEncrypted, loginRequest.EncryptionKeyID)
		if err != nil {
			common.ApiErrorT(c, "Username or password is incorrect, or user has been banned")
			return
		}
	}
	if username == "" || password == "" {
		common.ApiErrorT(c, "Invalid parameters")
		return
	}
	user := model.User{
		Username: username,
		Password: password,
	}
	err = user.ValidateAndFill()
	if err != nil {
		switch {
		case errors.Is(err, model.ErrDatabase):
			common.SysLog(common.LogText("Login database error for user %s: %v", username, err))
			common.ApiErrorT(c, "Database error, please contact the administrator")
		case errors.Is(err, model.ErrUserEmptyCredentials):
			common.ApiErrorT(c, "Invalid parameters")
		default:
			common.ApiErrorT(c, "Username or password is incorrect, or user has been banned")
		}
		return
	}

	setupLogin(&user, nil, c)
}

// loginMethodFromContext 根据请求路径推导登录方式，用于登录审计日志。
func loginMethodFromContext(c *gin.Context) string {
	if method := c.GetString("login_method"); method != "" {
		return method
	}
	switch c.FullPath() {
	case "/api/user/login":
		return "password"
	case "/api/user/login/2fa":
		return "2fa"
	case "/api/user/passkey/login/finish":
		return "passkey"
	case "/api/oauth/wechat":
		return "wechat"
	case "/api/oauth/telegram/login":
		return "telegram"
	case "/api/oauth/:provider":
		if provider := c.Param("provider"); provider != "" {
			return "oauth:" + provider
		}
		return "oauth"
	default:
		return "unknown"
	}
}

// recordLoginAudit 记录登录成功审计日志（对所有用户启用，仅记录成功，不记录失败）。
func recordLoginAudit(user *model.User, c *gin.Context) {
	method := loginMethodFromContext(c)
	ip := c.ClientIP()
	extra := model.AuditOther{
		LoginMethod: method,
		UserAgent:   c.Request.UserAgent(),
	}
	content := fmt.Sprintf("Logged in successfully via %s", method)
	params := map[string]any{
		"method": method,
	}
	if verifiedMethod := c.GetString("login_verification_method"); verifiedMethod != "" {
		params["verification_method"] = verifiedMethod
	}
	model.RecordLoginLog(user.Id, user.Role, user.Username, content, ip, "login", params, extra, c)
}

// setupLogin evaluates the shared login policy after primary authentication.
// Only a completed Passkey ceremony may go directly to session issuance. A
// pending legacy GitHub binding rewrite travels inside the challenge and is
// written only when the verification completes.
func setupLogin(user *model.User, migration *service.LegacyGitHubMigration, c *gin.Context) {
	challenge, err := service.StartLoginVerification(user, loginMethodFromContext(c), migration)
	if err != nil {
		writeSecurityOperationError(c, err)
		return
	}
	if challenge != nil {
		setAuthNoStore(c)
		common.ApiSuccess(c, challenge)
		return
	}
	setupLoginAtAuthVersion(user, user.AuthVersion, c)
}

func setupLoginAtAuthVersion(user *model.User, expectedAuthVersion int64, c *gin.Context) {
	if user == nil || user.Id <= 0 || user.Status != common.UserStatusEnabled {
		// access_v2：账号停用只给中性原因，不再指向已删除的旧风控申诉路由。
		reason := "账号已被停用"
		if user != nil && strings.TrimSpace(user.Remark) != "" {
			reason = strings.TrimSpace(user.Remark)
		}
		c.JSON(http.StatusForbidden, gin.H{
			"success": false,
			"code":    "ACCOUNT_DISABLED",
			"message": "账号已被停用：" + reason + "。如有疑问请联系管理员。",
			"data":    gin.H{"reason": reason},
		})
		return
	}
	// access_v2：登录只读 users.status；不再恢复任何历史会话（安全语义：
	// 被吊销的会话必须重新登录，auth_version 递增已让旧 JWT 失效）。
	currentUser, err := model.GetSelfUserById(user.Id)
	if err != nil {
		common.ApiError(c, err)
		return
	}
	var bundle *service.AuthBundle
	if expectedAuthVersion > 0 {
		bundle, err = service.CreateLoginSessionAtAuthVersion(
			user.Id,
			expectedAuthVersion,
			loginMethodFromContext(c),
			c.ClientIP(),
			c.Request.UserAgent(),
		)
	} else {
		bundle, err = service.CreateLoginSession(
			user.Id,
			loginMethodFromContext(c),
			c.ClientIP(),
			c.Request.UserAgent(),
		)
	}
	if err != nil {
		writeAuthSessionError(c, err)
		return
	}
	writeLoginResponse(c, currentUser, bundle)
}

func writeLoginResponse(c *gin.Context, user *model.User, bundle *service.AuthBundle) {
	c.Set("login_method", bundle.Session.LoginMethod)
	model.UpdateUserLastLoginAt(user.Id)
	service.WriteRefreshCookie(c, bundle.RefreshToken)
	setAuthNoStore(c)
	recordLoginAudit(user, c)
	c.JSON(http.StatusOK, gin.H{
		"message": "",
		"success": true,
		"data": gin.H{
			"access_token":      bundle.AccessToken,
			"token_type":        bundle.TokenType,
			"access_expires_at": bundle.AccessExpiresAt,
			"session":           bundle.Session,
			"user":              buildSelfUserData(user),
		},
	})
}

func Register(c *gin.Context) {
	if !common.RegisterEnabled {
		common.ApiErrorT(c, "New user registration has been disabled by administrator")
		return
	}
	if !common.PasswordRegisterEnabled {
		common.ApiErrorT(c, "Password registration has been disabled by administrator, please use third-party account verification")
		return
	}
	var user model.User
	err := common.DecodeJson(c.Request.Body, &user)
	if err != nil {
		// 带上解析错误，便于定位前端/客户端请求体问题（不含敏感信息）。
		common.SysLog("register decode body failed: " + err.Error())
		c.JSON(http.StatusBadRequest, gin.H{
			"success": false,
			"code":    "INVALID_BODY",
			"message": "无效的参数: " + err.Error(),
		})
		return
	}
	// access_v2：注册来源只做画像记录，不做任何风控判定/拒绝。
	clientIp := c.ClientIP()
	riskUa := strings.TrimSpace(c.Request.UserAgent())
	if len(riskUa) > 500 {
		riskUa = riskUa[:500]
	}
	user.Username = strings.TrimSpace(user.Username)
	user.Email = model.NormalizeEmail(user.Email)
	// 一次性邮箱域名黑名单（spec 330）：刷号军团常用 yopmail / mailinator 批量注册，
	// 在创建账号前直接拒绝，避免污染用户表与风控事件。
	if operation_setting.IsDisposableEmail(user.Email) {
		c.JSON(http.StatusBadRequest, gin.H{
			"success": false,
			"code":    "DISPOSABLE_EMAIL_NOT_ALLOWED",
			"message": "不支持一次性邮箱注册，请使用常用邮箱",
		})
		return
	}
	// 邮箱白名单硬校验：
	//  - 优先用注册专用白名单 RegisterEmailWhitelist（完整邮箱/@域名/裸域名）；
	//  - 未配置时回落到「基础身份验证」的邮箱域名白名单 EmailDomainWhitelist（需开启域名限制）。
	// 命中白名单才允许注册。
	registerWhitelist := strings.TrimSpace(common.RegisterEmailWhitelist)
	enforceWhitelist := registerWhitelist != ""
	if !enforceWhitelist && common.EmailDomainRestrictionEnabled && len(common.EmailDomainWhitelist) > 0 {
		enforceWhitelist = true
		registerWhitelist = strings.Join(common.EmailDomainWhitelist, ",")
	}
	// 硬拦截（Krisphyn）：开启「注册须绑定 OAuth」后，注册必须携带注册前完成的
	// 第三方账号预绑定票据；没有票据直接拒绝，账号根本不会创建。
	prebindProvider, prebindID := "", ""
	registerTicket := ""
	if common.RegisterOAuthRequired {
		ticket := strings.TrimSpace(user.RegisterTicket)
		if ticket == "" {
			c.JSON(http.StatusBadRequest, gin.H{
				"success": false,
				"code":    "REGISTER_OAUTH_REQUIRED",
				"message": "请先绑定第三方账号后再注册",
			})
			return
		}
		registerTicket = ticket
		flow, ferr := model.GetAuthFlow(ticket, model.AuthFlowMatch{
			Purpose: model.AuthFlowPurposeRegisterPrebind,
		})
		if ferr != nil {
			c.JSON(http.StatusBadRequest, gin.H{
				"success": false,
				"code":    "REGISTER_OAUTH_TICKET_INVALID",
				"message": "第三方绑定已失效，请重新绑定后再注册",
			})
			return
		}
		var payload struct {
			Provider       string `json:"provider"`
			ProviderUserID string `json:"provider_user_id"`
		}
		if err := common.UnmarshalJsonStr(flow.Payload, &payload); err != nil ||
			strings.TrimSpace(payload.Provider) == "" || strings.TrimSpace(payload.ProviderUserID) == "" {
			c.JSON(http.StatusBadRequest, gin.H{
				"success": false,
				"code":    "REGISTER_OAUTH_TICKET_INVALID",
				"message": "第三方绑定信息无效，请重新绑定后再注册",
			})
			return
		}
		prebindProvider, prebindID = payload.Provider, payload.ProviderUserID
	}

	if enforceWhitelist && !emailAllowedForRegister(user.Email, registerWhitelist) {
		c.JSON(http.StatusBadRequest, gin.H{
			"success": false,
			"message": "该邮箱不在注册白名单内，请更换邮箱或联系管理员",
		})
		return
	}
	if user.Username == "" {
		common.ApiErrorT(c, "Invalid parameters")
		return
	}
	if err := common.Validate.Struct(&user); err != nil {
		common.ApiErrorT(c, "Invalid input {{error}}", map[string]any{"error": err.Error()})
		return
	}
	if common.EmailVerificationEnabled {
		if user.Email == "" || user.VerificationCode == "" {
			common.ApiErrorT(c, "Email verification is enabled, please enter email address and verification code")
			return
		}
		// 发送验证码时邮箱已规范化为小写，这里必须用同样的规范化再校验，
		// 否则 Gmail.COM 这类大小写变体会永远查不到 key，报「验证码错误」。
		if !common.VerifyCodeWithKey(model.NormalizeEmail(user.Email), user.VerificationCode, common.EmailVerificationPurpose) {
			common.ApiErrorT(c, "Verification code is incorrect or has expired")
			return
		}
		if err := model.EnsureEmailAvailable(model.NormalizeEmail(user.Email), 0); err != nil {
			if errors.Is(err, model.ErrEmailAlreadyTaken) {
				common.ApiErrorT(c, "Email address is already in use")
				return
			}
			common.ApiErrorT(c, "Database error, please contact the administrator")
			return
		}
	}
	emailForExistCheck := ""
	if common.EmailVerificationEnabled {
		emailForExistCheck = user.Email
	}
	exist, err := model.CheckUserExistOrDeleted(user.Username, emailForExistCheck)
	if err != nil {
		common.ApiErrorT(c, "Database error, please contact the administrator")
		common.SysLog(common.LogText("CheckUserExistOrDeleted error: %v", err))
		return
	}
	if exist {
		common.ApiErrorT(c, "Username already exists or has been deleted")
		return
	}
	affCode := user.AffCode // this code is the inviter's code, not the user's own code
	inviterId, _ := model.GetUserIdByAffCode(affCode)
	cleanUser := model.User{
		Username:    user.Username,
		Password:    user.Password,
		DisplayName: user.Username,
		InviterId:   inviterId,
		Role:        common.RoleCommonUser, // 明确设置角色为普通用户
		SignUpIp:    clientIp,
		SignUpUa:    riskUa,
	}
	if common.EmailVerificationEnabled {
		cleanUser.Email = model.NormalizeEmail(user.Email)
	}
	if user.DeclarationAccepted {
		cleanUser.DeclarationAcceptedAt = common.GetTimestamp()
		cleanUser.DeclarationIp = c.ClientIP()
	}
	// 把预绑定的第三方账号直接写入新用户，注册完成即已绑定。
	if prebindProvider != "" {
		if provider := oauth.GetProvider(prebindProvider); provider != nil {
			provider.SetProviderUserID(&cleanUser, prebindID)
		} else {
			c.JSON(http.StatusBadRequest, gin.H{
				"success": false,
				"code":    "REGISTER_OAUTH_TICKET_INVALID",
				"message": "不支持的第三方登录方式",
			})
			return
		}
	}
	// 校验都通过后再消费预绑定票据，避免邮箱/验证码等失败把票据白白烧掉。
	if registerTicket != "" {
		if _, ferr := model.ConsumeAuthFlow(registerTicket, model.AuthFlowMatch{
			Purpose: model.AuthFlowPurposeRegisterPrebind,
		}); ferr != nil {
			c.JSON(http.StatusBadRequest, gin.H{
				"success": false,
				"code":    "REGISTER_OAUTH_TICKET_INVALID",
				"message": "第三方绑定已失效，请重新绑定后再注册",
			})
			return
		}
	}
	if err := cleanUser.Insert(inviterId); err != nil {
		if errors.Is(err, model.ErrEmailAlreadyTaken) {
			common.ApiErrorT(c, "Email address is already in use")
			return
		}
		common.ApiError(c, err)
		return
	}

	// 获取插入后的用户ID
	var insertedUser model.User
	if err := model.DB.Where("username = ?", cleanUser.Username).First(&insertedUser).Error; err != nil {
		common.ApiErrorT(c, "User registration failed or user ID retrieval failed")
		return
	}

	// access_v2：注册成功后只做一次只读信号观察（默认全 shadow，零副作用）。
	observeRiskV2OnRegister(c, insertedUser.Id, insertedUser.Email, c.Request.UserAgent())

	// Rice「大白饭」：受邀用户注册成功，给邀请人累加永久额度（每邀请一人）。
	if insertedUser.InviterId > 0 {
		if err := model.GrantRiceInviteReward(int64(insertedUser.InviterId)); err != nil {
			common.SysError("rice: grant invite reward failed: " + err.Error())
		}
	}

	// 生成默认令牌
	if constant.GenerateDefaultToken {
		key, err := common.GenerateKey()
		if err != nil {
			common.ApiErrorT(c, "Failed to generate default token")
			common.SysLog(common.LogText("failed to generate token key: %s", err.Error()))
			return
		}
		// 生成默认令牌
		token := model.Token{
			UserId: insertedUser.Id, // 使用插入后的用户ID
			// 显式写 Enabled，不依赖 gorm 的 default:1（见 controller/token.go 同理）。
			Status:             common.TokenStatusEnabled,
			Name:               i18n.T(c, i18n.MsgUserDefaultTokenName, map[string]any{"Username": cleanUser.Username}),
			Key:                key,
			CreatedTime:        common.GetTimestamp(),
			AccessedTime:       common.GetTimestamp(),
			ExpiredTime:        -1,     // 永不过期
			RemainQuota:        500000, // 示例额度
			UnlimitedQuota:     true,
			ModelLimitsEnabled: false,
		}
		token.AllowUserQuotaQuery = true
		if setting.DefaultUseAutoGroup {
			token.Group = "auto"
		}
		if err := token.Insert(); err != nil {
			common.ApiErrorT(c, "Failed to create default token")
			return
		}
	}

	// 注册成功后自动登录（签发会话），便于在同一流程内继续完成
	// 「Part 2 绑定第三方账号 / Part 3 身份声明」，无需用户手动再登录一次。
	if bundle, err := service.CreateLoginSession(insertedUser.Id, "register", c.ClientIP(), c.Request.UserAgent()); err == nil {
		if currentUser, err2 := model.GetSelfUserById(insertedUser.Id); err2 == nil {
			writeLoginResponse(c, currentUser, bundle)
			return
		}
	}
	c.JSON(http.StatusOK, gin.H{
		"success": true,
		"message": "",
	})
	return
}

// emailAllowedForRegister 判断邮箱是否命中注册白名单。
// 白名单项：完整邮箱（a@b.com）、@域名（@b.com）或裸域名（b.com）。
func emailAllowedForRegister(email, whitelist string) bool {
	email = strings.ToLower(strings.TrimSpace(email))
	if email == "" {
		return false
	}
	domain := ""
	if i := strings.LastIndex(email, "@"); i >= 0 {
		domain = email[i+1:]
	}
	entries := strings.FieldsFunc(whitelist, func(r rune) bool {
		return r == ',' || r == ';' || r == '\n' || r == '\r' || r == ' ' || r == '\t'
	})
	for _, raw := range entries {
		entry := strings.ToLower(strings.TrimSpace(raw))
		if entry == "" {
			continue
		}
		if strings.HasPrefix(entry, "@") {
			if domain != "" && domain == strings.TrimPrefix(entry, "@") {
				return true
			}
			continue
		}
		if strings.Contains(entry, "@") {
			if email == entry {
				return true
			}
			continue
		}
		if domain != "" && domain == entry {
			return true
		}
	}
	return false
}

func GetAllUsers(c *gin.Context) {
	pageInfo := common.GetPageQuery(c)
	sortOptions := model.NewUserSortOptions(c.Query("sort_by"), c.Query("sort_order"))
	users, total, err := model.GetAllUsers(pageInfo, sortOptions)
	if err != nil {
		common.ApiError(c, err)
		return
	}

	pageInfo.SetTotal(int(total))
	pageInfo.SetItems(users)

	common.ApiSuccess(c, pageInfo)
	return
}

func SearchUsers(c *gin.Context) {
	keyword := c.Query("keyword")
	group := c.Query("group")
	var role *int
	if roleStr := c.Query("role"); roleStr != "" {
		if parsed, err := strconv.Atoi(roleStr); err == nil {
			role = &parsed
		}
	}
	var status *int
	if statusStr := c.Query("status"); statusStr != "" {
		if parsed, err := strconv.Atoi(statusStr); err == nil {
			status = &parsed
		}
	}
	pageInfo := common.GetPageQuery(c)
	sortOptions := model.NewUserSortOptions(c.Query("sort_by"), c.Query("sort_order"))
	users, total, err := model.SearchUsers(keyword, group, role, status, pageInfo.GetStartIdx(), pageInfo.GetPageSize(), sortOptions)
	if err != nil {
		common.ApiError(c, err)
		return
	}

	pageInfo.SetTotal(int(total))
	pageInfo.SetItems(users)
	common.ApiSuccess(c, pageInfo)
	return
}

func canManageTargetRole(myRole int, targetRole int) bool {
	return myRole == common.RoleRootUser || myRole > targetRole
}

func GetUser(c *gin.Context) {
	id, err := strconv.Atoi(c.Param("id"))
	if err != nil {
		common.ApiError(c, err)
		return
	}
	user, err := model.GetUserById(id, false)
	if err != nil {
		common.ApiError(c, err)
		return
	}
	myRole := c.GetInt("role")
	if !canManageTargetRole(myRole, user.Role) {
		common.ApiErrorT(c, "No permission to access users of same or higher level")
		return
	}
	user.AdminPermissions = authz.Capabilities(user.Id, user.Role)
	c.JSON(http.StatusOK, gin.H{
		"success": true,
		"message": "",
		"data":    user,
	})
	return
}

type TransferAffQuotaRequest struct {
	Quota int `json:"quota" binding:"required"`
}

func TransferAffQuota(c *gin.Context) {
	if !requirePaymentCompliance(c) {
		return
	}

	id := c.GetInt("id")
	user, err := model.GetUserById(id, true)
	if err != nil {
		common.ApiError(c, err)
		return
	}
	tran := TransferAffQuotaRequest{}
	if err := c.ShouldBindJSON(&tran); err != nil {
		common.ApiError(c, err)
		return
	}
	err = user.TransferAffQuotaToQuota(tran.Quota)
	var message *common.Message
	if errors.As(err, &message) {
		common.ApiError(c, err)
		return
	}
	if err != nil {
		common.ApiErrorT(c, "Transfer failed {{error}}", map[string]any{"error": err.Error()})
		return
	}
	common.ApiSuccessT(c, "Transfer successful", nil)
}

// TransferRebateQuota 将充值返佣余额转入钱包额度（与邀请奖励分开）。
func TransferRebateQuota(c *gin.Context) {
	if !requirePaymentCompliance(c) {
		return
	}

	id := c.GetInt("id")
	user, err := model.GetUserById(id, true)
	if err != nil {
		common.ApiError(c, err)
		return
	}
	tran := TransferAffQuotaRequest{}
	if err := c.ShouldBindJSON(&tran); err != nil {
		common.ApiError(c, err)
		return
	}
	err = user.TransferRebateQuotaToQuota(tran.Quota)
	if err != nil {
		common.ApiErrorT(c, "Transfer failed {{error}}", map[string]any{"error": err.Error()})
		return
	}
	common.ApiSuccessT(c, "Transfer successful", nil)
}

func GetAffCode(c *gin.Context) {
	id := c.GetInt("id")
	user, err := model.GetUserById(id, true)
	if err != nil {
		common.ApiError(c, err)
		return
	}
	if user.AffCode == "" {
		user.AffCode = common.GetRandomString(4)
		if err := user.Update(false); err != nil {
			common.ApiError(c, err)
			return
		}
	}
	c.JSON(http.StatusOK, gin.H{
		"success": true,
		"message": "",
		"data":    user.AffCode,
	})
	return
}

func GetSelf(c *gin.Context) {
	id := c.GetInt("id")
	userRole := c.GetInt("role")
	user, err := model.GetSelfUserById(id)
	if err != nil {
		common.ApiError(c, err)
		return
	}
	responseData := buildSelfUserData(user)
	// The authenticated role is loaded from GetUserCache. It should equal the
	// row role, but use it for capabilities so GetSelf and login/refresh remain
	// consistent with the authorization decision made for this request.
	permissions := calculateUserPermissions(userRole)
	permissions["admin_permissions"] = authz.Capabilities(id, userRole)
	responseData["permissions"] = permissions

	c.JSON(http.StatusOK, gin.H{
		"success": true,
		"message": "",
		"data":    responseData,
	})
	return
}

// buildSelfUserData is the single safe dashboard-user DTO used by GetSelf,
// login and refresh. It intentionally excludes password, management PAT and
// administrator-only remarks.
func buildSelfUserData(user *model.User) map[string]any {
	userSetting := user.GetSetting()
	permissions := calculateUserPermissions(user.Role)
	permissions["admin_permissions"] = authz.Capabilities(user.Id, user.Role)
	return map[string]any{
		"id":           user.Id,
		"username":     user.Username,
		"display_name": user.DisplayName,
		"avatar":       user.Avatar,
		// spec 039 身份声明：0 = 未声明；>0 = 已声明的 unix 时间戳。
		"declaration_accepted_at": user.DeclarationAcceptedAt,
		"declaration_ip":          user.DeclarationIp,
		"has_password":            user.HasPassword,
		"role":                    user.Role,
		"status":                  user.Status,
		"email":                   user.Email,
		"github_id":               user.GitHubId,
		"discord_id":              user.DiscordId,
		"oidc_id":                 user.OidcId,
		"wechat_id":               user.WeChatId,
		"telegram_id":             user.TelegramId,
		"group":                   user.Group,
		"quota":                   user.Quota,
		"used_quota":              user.UsedQuota,
		"request_count":           user.RequestCount,
		"aff_code":                user.AffCode,
		"aff_count":               user.AffCount,
		"aff_quota":               user.AffQuota,
		"aff_history_quota":       user.AffHistoryQuota,
		"rebate_quota":            user.RebateQuota,
		"rebate_history_quota":    user.RebateHistory,
		"inviter_id":              user.InviterId,
		"linux_do_id":             user.LinuxDOId,
		"setting":                 user.Setting,
		"stripe_customer":         user.StripeCustomer,
		"sidebar_modules":         userSetting.SidebarModules, // 正确提取sidebar_modules字段
		"permissions":             permissions,
	}
}

// 计算用户权限的辅助函数
func calculateUserPermissions(userRole int) map[string]any {
	permissions := map[string]any{}

	// 根据用户角色计算权限
	if userRole == common.RoleRootUser {
		// 超级管理员不需要边栏设置功能
		permissions["sidebar_settings"] = false
		permissions["sidebar_modules"] = map[string]any{}
	} else if userRole == common.RoleAdminUser {
		// 管理员可以设置边栏，但不包含系统设置功能
		permissions["sidebar_settings"] = true
		permissions["sidebar_modules"] = map[string]any{
			"admin": map[string]any{
				"setting": false, // 管理员不能访问系统设置
			},
		}
	} else {
		// 普通用户只能设置个人功能，不包含管理员区域
		permissions["sidebar_settings"] = true
		permissions["sidebar_modules"] = map[string]any{
			"admin": false, // 普通用户不能访问管理员区域
		}
	}

	return permissions
}

// 根据用户角色生成默认的边栏配置
func generateDefaultSidebarConfig(userRole int) string {
	defaultConfig := map[string]any{}

	// 聊天区域 - 所有用户都可以访问
	defaultConfig["chat"] = map[string]any{
		"enabled":    true,
		"playground": true,
		"chat":       true,
	}

	// 控制台区域 - 所有用户都可以访问
	defaultConfig["console"] = map[string]any{
		"enabled":    true,
		"detail":     true,
		"token":      true,
		"log":        true,
		"midjourney": true,
		"task":       true,
	}

	// 个人中心区域 - 所有用户都可以访问
	defaultConfig["personal"] = map[string]any{
		"enabled":  true,
		"topup":    true,
		"personal": true,
	}

	// 管理员区域 - 根据角色决定
	if userRole == common.RoleAdminUser {
		// 管理员可以访问管理员区域，但不能访问系统设置
		defaultConfig["admin"] = map[string]any{
			"enabled":    true,
			"channel":    true,
			"models":     true,
			"redemption": true,
			"user":       true,
			"setting":    false, // 管理员不能访问系统设置
		}
	} else if userRole == common.RoleRootUser {
		// 超级管理员可以访问所有功能
		defaultConfig["admin"] = map[string]any{
			"enabled":    true,
			"channel":    true,
			"models":     true,
			"redemption": true,
			"user":       true,
			"setting":    true,
		}
	}
	// 普通用户不包含admin区域

	// 转换为JSON字符串
	configBytes, err := common.Marshal(defaultConfig)
	if err != nil {
		common.SysLog(common.LogText("failed to generate the default sidebar config: %s", err.Error()))
		return ""
	}

	return string(configBytes)
}

func GetUserModels(c *gin.Context) {
	id, err := strconv.Atoi(c.Param("id"))
	if err != nil {
		id = c.GetInt("id")
	}
	user, err := model.GetUserCache(id)
	if err != nil {
		common.ApiError(c, err)
		return
	}
	// 管理员/root 不受「用户可选分组」白名单限制（与 GetUsableGroupsForRole、
	// TokenAuth 一致），这样管理员为未上架分组（如 Test）也能在游乐场拉到模型。
	groups := service.GetUsableGroupsForUser(id, user.Group, c.GetInt("role"))
	group := c.Query("group")
	// type=chat 时只返回对话类模型：游乐场聊天模式用，避免音频/图像/视频模型混进聊天下拉。
	// 不传 type 保持原有行为（密钥配置、CC-Switch 等仍需要全量列表）。
	modelType := strings.TrimSpace(c.Query("type"))
	var groupsToQuery []string
	switch {
	case group == "":
		for g := range groups {
			groupsToQuery = append(groupsToQuery, g)
		}
	case group == "auto":
		if _, ok := groups[group]; ok {
			groupsToQuery = service.GetUserAutoGroup(user.Group)
		}
	default:
		if _, ok := groups[group]; ok {
			groupsToQuery = []string{group}
		}
	}
	models := make([]string, 0)
	seen := make(map[string]struct{})
	for _, g := range groupsToQuery {
		for _, m := range model.GetGroupEnabledModels(g) {
			if _, ok := seen[m]; ok {
				continue
			}
			if !modelMatchesType(g, m, modelType) {
				continue
			}
			seen[m] = struct{}{}
			models = append(models, m)
		}
	}
	// auto 分组保留配置顺序：它代表回退优先级，用户需要在模型下拉里看到
	// 高优先级分组的模型排在前面。其余场景排序，保证列表稳定。
	if group != "auto" {
		slices.Sort(models)
	}
	c.JSON(http.StatusOK, gin.H{
		"success": true,
		"message": "",
		"data":    models,
	})
	return
}

// modelMatchesType applies the optional ?type= filter. Media kinds with a
// structural capability (image/video) are decided by what an enabled channel in
// that group can actually serve, so a video model named without a media word
// (MiniMax-H3) never reaches the chat picker. Audio keeps the name classifier
// the TTS pages already use.
func modelMatchesType(group, modelName, modelType string) bool {
	if modelType == "" {
		return true
	}
	switch modelType {
	case string(model.MediaKindImage), string(model.MediaKindVideo):
		return model.GroupServesMediaKind(group, modelName, model.MediaKind(modelType))
	}
	classified := perfmetrics.ClassifyModelType(modelName)
	if modelType == "chat" {
		if classified != "chat" {
			return false
		}
		return !model.GroupServesMediaKind(group, modelName, model.MediaKindImage) &&
			!model.GroupServesMediaKind(group, modelName, model.MediaKindVideo)
	}
	return classified == modelType
}

func UpdateUser(c *gin.Context) {
	var updatedUser model.User
	err := common.DecodeJson(c.Request.Body, &updatedUser)
	if err != nil || updatedUser.Id == 0 {
		common.ApiErrorT(c, "Invalid parameters")
		return
	}
	updatedUser.Username = strings.TrimSpace(updatedUser.Username)
	if updatedUser.Username == "" {
		common.ApiErrorT(c, "Invalid parameters")
		return
	}
	if err := common.Validate.StructExcept(&updatedUser, "Password"); err != nil {
		common.ApiErrorT(c, "Invalid input {{error}}", map[string]any{"error": err.Error()})
		return
	}
	originUser, err := model.GetUserById(updatedUser.Id, false)
	if err != nil {
		common.ApiError(c, err)
		return
	}
	if updatedUser.Role != common.RoleGuestUser && updatedUser.Role != originUser.Role {
		common.ApiErrorT(c, "Invalid parameters")
		return
	}
	updatedUser.Role = originUser.Role
	myRole := c.GetInt("role")
	if !canManageTargetRole(myRole, originUser.Role) {
		common.ApiErrorT(c, "No permission to update users of same or higher permission level")
		return
	}
	updatePassword := updatedUser.Password != ""
	auditParams := map[string]any{
		"username": originUser.Username,
		"id":       updatedUser.Id,
	}
	// Resetting a password or rewriting the admin permission matrix changes what
	// the managed account can do or who can sign in to it.
	if updatePassword || updatedUser.AdminPermissions != nil {
		authorization := requireAdminUserProof(c, service.VerificationScopeAdminUserUpdate, service.AdminUserContext{UserID: updatedUser.Id})
		if authorization == nil {
			return
		}
		auditParams["verification_method"] = authorization.Method
		auditParams["password_reset"] = updatePassword
		auditParams["admin_permissions_updated"] = updatedUser.AdminPermissions != nil
	}
	authzTouched := false
	if err := model.DB.Transaction(func(tx *gorm.DB) error {
		if err := updatedUser.EditWithTx(tx, updatePassword); err != nil {
			return err
		}
		touched, err := updateAdminPermissionsForUserInTx(c, tx, updatedUser.Id, originUser.Role, updatedUser.AdminPermissions)
		authzTouched = touched
		return err
	}); err != nil {
		common.ApiError(c, err)
		return
	}
	if authzTouched {
		model.BumpSyncTopic(model.SyncTopicAuthz)
		if err := authz.ReloadPolicy(); err != nil {
			common.ApiError(c, err)
			return
		}
	}
	if updatedUser.AuthVersion > originUser.AuthVersion {
		if _, err := model.RevokeAllUserSessions(updatedUser.Id, "admin_user_update"); err != nil {
			common.ApiError(c, err)
			return
		}
	}
	if err := model.PublishUserAuthCache(updatedUser.Id); err != nil {
		common.ApiError(c, err)
		return
	}
	recordManageAuditFor(c, updatedUser.Id, "user.update", auditParams)
	c.JSON(http.StatusOK, gin.H{
		"success": true,
		"message": "",
	})
	return
}

func AdminClearUserBinding(c *gin.Context) {
	id, err := strconv.Atoi(c.Param("id"))
	if err != nil {
		common.ApiErrorT(c, "Invalid parameters")
		return
	}

	bindingType := strings.ToLower(strings.TrimSpace(c.Param("binding_type")))
	if bindingType == "" {
		common.ApiErrorT(c, "Invalid parameters")
		return
	}

	user, err := model.GetUserById(id, false)
	if err != nil {
		common.ApiError(c, err)
		return
	}

	myRole := c.GetInt("role")
	if !canManageTargetRole(myRole, user.Role) {
		common.ApiErrorT(c, "No permission to access users of same or higher level")
		return
	}
	authorization := requireAdminUserProof(c, service.VerificationScopeAdminUserBindingClear, service.AdminUserBindingContext{UserID: user.Id, BindingType: bindingType})
	if authorization == nil {
		return
	}

	if err := user.ClearBinding(bindingType); err != nil {
		common.ApiError(c, err)
		return
	}

	recordManageAuditFor(c, user.Id, "user.binding_clear", map[string]any{
		"bindingType":         bindingType,
		"username":            user.Username,
		"verification_method": authorization.Method,
	})

	c.JSON(http.StatusOK, gin.H{
		"success": true,
		"message": "success",
	})
}

// avatarURLMaxLen 头像链接长度上限（DB 列 varchar(512)）。
const avatarURLMaxLen = 512

// avatarGitHubSource 显式「使用 GitHub 头像」的特殊值（spec 043）。
//
// 与外链 / 自托管路径不同，它不是一个 URL，而是告诉前端「按 github_id 取
// GitHub 官方头像」。前端 lib/avatar.ts 的 resolveAvatarUrl 识别该值；
// 后端校验必须已绑定 GitHub，否则该值无意义直接拒绝。
const avatarGitHubSource = "github"

// selfHostedAvatarPattern 本服务自托管头像路径：/api/avatar/<uid> 或 /api/avatar/<uid>?v=<ts>。
//
// 上传接口（controller/user_avatar.go）产出的就是这个形态，因此保存时必须放行；
// 但必须同时校验 <uid> == 当前登录用户，否则用户可以把自己的头像指向别人的
// /api/avatar/2（越权引用 + 让 A 的页面显示 B 的图）。
// 只允许纯数字 uid 与纯数字 v，杜绝任何注入/绕过写法。
var selfHostedAvatarPattern = regexp.MustCompile(`^/api/avatar/([0-9]+)(\?v=[0-9]+)?$`)

// validateAvatarURL 校验并规范化用户提交的头像链接（spec 036）。
//
// 安全设计（老板硬要求，防恶意代码）：
//  0. 自托管路径：仅放行「指向自己」的 /api/avatar/<uid>[?v=<ts>]（上传接口产出），
//     其余相对路径（/etc/passwd、//evil.com、../x）一律拒绝；
//  1. 协议白名单：仅 http / https —— 拒绝 javascript: / data: / vbscript: / file: / blob: 等
//     可执行或本地协议（这些若被渲染进 href 或标签会造成 XSS / 本地探测）；
//  2. 长度上限 avatarURLMaxLen，防超长 payload 撑爆 DB 与前端；
//  3. 拒绝控制字符与 HTML 属性逃逸字符（空格 < > " ' `），纵深防御 ——
//     即便前端某处误把 URL 拼进 HTML 属性，也无法闭合引号注入；
//  4. 必须含主机名（Host），拒绝 "//evil.com" 这类协议相对写法。
//
// 空串合法，表示「清除自定义头像」（回退 GitHub / 字母头像）。
func validateAvatarURL(raw string, userId int) (string, error) {
	value := strings.TrimSpace(raw)
	if value == "" {
		return "", nil
	}
	// 分支 -1：显式选择「使用 GitHub 头像」（spec 043）。
	// 这是前端按钮写入的特殊值，不是 URL；前端 resolveAvatarUrl 识别它并用
	// github_id 拼固定域名地址。必须校验已绑定 GitHub，否则该值无意义。
	if value == avatarGitHubSource {
		user, err := model.GetUserById(userId, true)
		if err != nil || user == nil || strings.TrimSpace(user.GitHubId) == "" {
			return "", errors.New("尚未绑定 GitHub，无法使用 GitHub 头像")
		}
		return value, nil
	}
	if len(value) > avatarURLMaxLen {
		return "", errors.New("头像链接过长（最多 512 字符）")
	}
	// 分支 0：本服务自托管头像（上传接口产出）—— 必须指向当前用户自己。
	if m := selfHostedAvatarPattern.FindStringSubmatch(value); m != nil {
		ownerId, convErr := strconv.Atoi(m[1])
		if convErr != nil || ownerId != userId {
			return "", errors.New("头像地址不合法")
		}
		return value, nil
	}
	for _, r := range value {
		if r < 0x20 || r == 0x7f || r == ' ' || r == '<' || r == '>' || r == '"' || r == '\'' || r == '`' {
			return "", errors.New("头像链接包含非法字符")
		}
	}
	parsed, err := url.Parse(value)
	if err != nil {
		return "", errors.New("头像链接格式不正确")
	}
	if parsed.Scheme != "http" && parsed.Scheme != "https" {
		return "", errors.New("头像链接必须以 http:// 或 https:// 开头")
	}
	if parsed.Host == "" {
		return "", errors.New("头像链接缺少主机名")
	}
	return parsed.String(), nil
}

// PostIdentityDeclaration 记录用户的「非中国大陆用户身份声明」（spec 039）。
//
// 业务背景：本站不向中国大陆地区提供。用户需在个人资料页确认自己不是中国大陆
// 用户，声明后其账户才可解锁「需声明分组」（如各类海外模型分组，见
// operation_setting.DeclarationSetting.OverseasGroupsJSON）。
//
// 服务端职责只有「留痕」：写入确认时间戳 + 来源 IP。协议正文由前端承载，
// 不落库（避免多语言文本进 DB 造成迁移负担）。
//
// 幂等：重复提交不会覆盖首次声明时间与 IP（声明不可撤回，凭证以首次为准）。
func PostIdentityDeclaration(c *gin.Context) {
	userId := c.GetInt("id")
	if userId <= 0 {
		c.JSON(http.StatusUnauthorized, gin.H{"success": false, "message": "未登录"})
		return
	}
	now := common.GetTimestamp()
	ip := c.ClientIP()
	if err := model.UpdateUserDeclaration(userId, now, ip); err != nil {
		common.ApiError(c, err)
		return
	}
	// 回读真实值：重复提交时返回的是首次声明时间，而不是本次时间。
	user, err := model.GetUserById(userId, false)
	if err != nil || user == nil {
		common.ApiError(c, err)
		return
	}
	logger.LogInfo(c, fmt.Sprintf("user %d accepted identity declaration", userId))
	// 审计留痕（spec 042）：身份声明是合规留痕动作，必须可审计（谁在何时、
	// 从哪个 IP 做的声明）。重复提交也会记录，内容模板本身不含 IP，IP 已由
	// RecordAuditLog 自动落 other.ip。
	recordUserOperationAudit(c, userId, "user.declaration", map[string]any{})
	common.ApiSuccess(c, gin.H{
		"declaration_accepted_at": user.DeclarationAcceptedAt,
		"declaration_ip":          user.DeclarationIp,
	})
}

// PostReferralDeclaration 记录用户推荐计划声明（Krisphyn）。
// 用户须确认「不做恶意邀请/刷额度」等承诺后才能转出推荐奖励。
// 幂等：重复提交不会覆盖首次确认时间（凭证以首次为准）。
func PostReferralDeclaration(c *gin.Context) {
	userId := c.GetInt("id")
	if userId <= 0 {
		c.JSON(http.StatusUnauthorized, gin.H{"success": false, "message": "未登录"})
		return
	}
	now := common.GetTimestamp()
	if err := model.UpdateUserReferralDeclaration(userId, now); err != nil {
		common.ApiError(c, err)
		return
	}
	user, err := model.GetUserById(userId, false)
	if err != nil || user == nil {
		common.ApiError(c, err)
		return
	}
	logger.LogInfo(c, fmt.Sprintf("user %d accepted referral declaration", userId))
	recordUserOperationAudit(c, userId, "user.referral_declaration", map[string]any{})
	common.ApiSuccess(c, gin.H{
		"referral_declaration_accepted_at": user.ReferralDeclarationAcceptedAt,
	})
}

func UpdateSelf(c *gin.Context) {
	var requestData map[string]any
	if err := common.DecodeJson(c.Request.Body, &requestData); err != nil {
		common.ApiErrorT(c, "Invalid parameters")
		return
	}

	passwordRequested := false
	if value, exists := requestData["password"]; exists && value != nil {
		password, isString := value.(string)
		passwordRequested = !isString || password != ""
	}
	succeeded, notificationFailed := false, false
	if passwordRequested {
		defer func() {
			recordUserSecurityAudit(c, c.GetInt("id"), "user.password_change", map[string]any{"success": succeeded, "notification_failed": notificationFailed})
		}()
	}
	// 检查是否是用户设置更新请求 (sidebar_modules 或 language)
	if sidebarModules, sidebarExists := requestData["sidebar_modules"]; sidebarExists && !passwordRequested {
		userId := c.GetInt("id")
		user, err := model.GetUserById(userId, false)
		if err != nil {
			common.ApiError(c, err)
			return
		}

		// 获取当前用户设置
		currentSetting := user.GetSetting()

		// 更新sidebar_modules字段
		if sidebarModulesStr, ok := sidebarModules.(string); ok {
			currentSetting.SidebarModules = sidebarModulesStr
		}

		if err := model.UpdateUserSetting(user.Id, currentSetting); err != nil {
			common.ApiErrorT(c, "Update failed")
			return
		}

		common.ApiSuccessT(c, "Update successful", nil)
		return
	}

	// 检查是否是语言偏好更新请求
	if language, langExists := requestData["language"]; langExists && !passwordRequested {
		userId := c.GetInt("id")
		user, err := model.GetUserById(userId, false)
		if err != nil {
			common.ApiError(c, err)
			return
		}

		// 获取当前用户设置
		currentSetting := user.GetSetting()

		// 更新language字段
		if langStr, ok := language.(string); ok {
			currentSetting.Language = langStr
		}

		if err := model.UpdateUserSetting(user.Id, currentSetting); err != nil {
			common.ApiErrorT(c, "Update failed")
			return
		}

		common.ApiSuccessT(c, "Update successful", nil)
		return
	}

	// 检查是否是头像链接更新请求（spec 036）。
	// 仅处理「链接式」；本地上传 / 恢复默认走独立端点 /api/user/avatar。
	// 空串表示清除自定义头像（前端回退 GitHub / 字母头像）。
	if avatarRaw, avatarExists := requestData["avatar"]; avatarExists && !passwordRequested {
		avatarStr, ok := avatarRaw.(string)
		if !ok {
			common.ApiErrorT(c, "Invalid parameters")
			return
		}
		// userId 传入是为了放行「指向自己」的自托管路径 /api/avatar/<uid>（上传接口产出）。
		normalized, err := validateAvatarURL(avatarStr, c.GetInt("id"))
		if err != nil {
			c.JSON(http.StatusOK, gin.H{"success": false, "message": err.Error()})
			return
		}
		if err := model.UpdateUserAvatar(c.GetInt("id"), normalized); err != nil {
			common.ApiError(c, err)
			return
		}
		// 审计留痕（spec 042/043）：仅在显式「切换到 GitHub 头像」时记一条。
		// PUT /self 也承担昵称等其它字段的更新，无差别埋点会刷屏。
		if normalized == avatarGitHubSource {
			recordUserOperationAudit(c, c.GetInt("id"), "user.avatar_github", map[string]any{})
		}
		common.ApiSuccessT(c, "Update successful", gin.H{"avatar": normalized})
		return
	}

	// 原有的用户信息更新逻辑
	var user model.User
	requestDataBytes, err := common.Marshal(requestData)
	if err != nil {
		common.ApiErrorT(c, "Invalid parameters")
		return
	}
	if err = common.Unmarshal(requestDataBytes, &user); err != nil {
		common.ApiErrorT(c, "Invalid parameters")
		return
	}

	if err := common.Validate.StructExcept(&user, "Password"); err != nil {
		common.ApiErrorT(c, "Invalid input")
		return
	}

	cleanUser := model.User{
		Id:          c.GetInt("id"),
		Username:    user.Username,
		Password:    user.Password,
		DisplayName: user.DisplayName,
	}
	if user.Password != "" {
		identity, ok := middleware.GetStepUpIdentity(c)
		if !ok {
			writeSecurityOperationError(c, service.ErrAuthTokenInvalid)
			return
		}
		current, err := model.GetUserById(identity.UserID, true)
		if err != nil {
			writeSecurityOperationError(c, err)
			return
		}
		firstPassword := current.Password == ""
		scope := service.VerificationScopePasswordChange
		if firstPassword {
			scope = service.VerificationScopePasswordSet
		}
		if middleware.RequireSecurityProof(c, service.VerificationOperation{Scope: scope}) == nil {
			return
		}
		cleanUser.OriginalPassword = user.OriginalPassword
		if err := model.ChangeUserPassword(identity, &cleanUser, firstPassword); err != nil {
			writeSecurityOperationError(c, err)
			return
		}
		succeeded = true
		notificationFailed = service.NotifyAccountSecurityChange(service.AccountMailLanguage(c, current.Id), current.Email, i18n.MsgSecurityEventPasswordUpdated) != nil
		if err := model.PublishUserAuthCache(cleanUser.Id); err != nil {
			writeSecurityOperationError(c, err)
			return
		}
		bundle, err := service.AdvanceCurrentSessionToUserVersion(identity, "password_changed")
		if err != nil {
			writeSecurityOperationError(c, err)
			return
		}
		data := authRotationData(bundle)
		data["has_password"] = true
		data["notification_warning"] = notificationFailed
		c.JSON(http.StatusOK, gin.H{
			"success": true,
			"message": "",
			"data":    data,
		})
		return
	}
	if err := cleanUser.Update(false); err != nil {
		common.ApiError(c, err)
		return
	}

	c.JSON(http.StatusOK, gin.H{"success": true, "message": ""})
	return
}

func DeleteUser(c *gin.Context) {
	id, err := strconv.Atoi(c.Param("id"))
	if err != nil {
		common.ApiError(c, err)
		return
	}
	originUser, err := model.GetUserById(id, false)
	if err != nil {
		common.ApiError(c, err)
		return
	}
	myRole := c.GetInt("role")
	if myRole <= originUser.Role {
		common.ApiErrorT(c, "No permission to update users of same or higher permission level")
		return
	}
	authorization := requireAdminUserProof(c, service.VerificationScopeAdminUserDelete, service.AdminUserContext{UserID: originUser.Id})
	if authorization == nil {
		return
	}
	revokedAccessTokens, err := model.HardDeleteUserById(id)
	if err != nil {
		common.ApiError(c, err)
		return
	}
	recordManageAuditFor(c, originUser.Id, "user.delete", map[string]any{
		"username":              originUser.Username,
		"id":                    originUser.Id,
		"verification_method":   authorization.Method,
		"revoked_access_tokens": revokedAccessTokens,
	})
	c.JSON(http.StatusOK, gin.H{
		"success": true,
		"message": "",
	})
	return
}

func DeleteSelf(c *gin.Context) {
	setAuthNoStore(c)
	succeeded := false
	var revokedAccessTokens int64
	defer func() {
		params := map[string]any{"success": succeeded}
		if succeeded {
			params["revoked_access_tokens"] = revokedAccessTokens
		}
		recordUserSecurityAudit(c, c.GetInt("id"), "user.account_delete", params)
	}()
	if middleware.RequireSecurityProof(c, service.VerificationOperation{Scope: service.VerificationScopeAccountDelete}) == nil {
		return
	}
	identity, _ := middleware.GetStepUpIdentity(c)
	var err error
	if revokedAccessTokens, err = model.DeleteUserForSession(identity); err != nil {
		if errors.Is(err, model.ErrCannotDeleteRootUser) {
			common.ApiErrorT(c, "Cannot delete super administrator account")
			return
		}
		writeSecurityOperationError(c, err)
		return
	}
	succeeded = true
	service.ClearRefreshCookie(c)
	c.JSON(http.StatusOK, gin.H{
		"success": true,
		"message": "",
		"data":    gin.H{},
	})
}

func CreateUser(c *gin.Context) {
	var user model.User
	err := common.DecodeJson(c.Request.Body, &user)
	user.Username = strings.TrimSpace(user.Username)
	if err != nil || user.Username == "" || user.Password == "" {
		common.ApiErrorT(c, "Invalid parameters")
		return
	}
	if err := common.Validate.Struct(&user); err != nil {
		common.ApiErrorT(c, "Invalid input {{error}}", map[string]any{"error": err.Error()})
		return
	}
	if !common.IsValidateRole(user.Role) {
		common.ApiErrorT(c, "Invalid parameters")
		return
	}
	if user.DisplayName == "" {
		user.DisplayName = user.Username
	}
	myRole := c.GetInt("role")
	if user.Role >= myRole {
		common.ApiErrorT(c, "Cannot create users with permission level equal to or higher than yourself")
		return
	}
	auditParams := map[string]any{"role": user.Role}
	// Creating an administrator grants privilege just like promoting one.
	if user.Role >= common.RoleAdminUser {
		authorization := requireAdminUserProof(c, service.VerificationScopeAdminUserCreate, service.AdminUserCreateContext{Role: user.Role})
		if authorization == nil {
			return
		}
		auditParams["verification_method"] = authorization.Method
	}
	// Even for admin users, we cannot fully trust them!
	cleanUser := model.User{
		Username:    user.Username,
		Password:    user.Password,
		DisplayName: user.DisplayName,
		Role:        user.Role, // 保持管理员设置的角色
	}
	authzTouched := false
	if err := model.DB.Transaction(func(tx *gorm.DB) error {
		if err := cleanUser.InsertWithTx(tx, 0); err != nil {
			return err
		}
		touched, err := updateAdminPermissionsForUserInTx(c, tx, cleanUser.Id, cleanUser.Role, user.AdminPermissions)
		authzTouched = touched
		return err
	}); err != nil {
		common.ApiError(c, err)
		return
	}
	if authzTouched {
		model.BumpSyncTopic(model.SyncTopicAuthz)
		if err := authz.ReloadPolicy(); err != nil {
			common.ApiError(c, err)
			return
		}
	}
	cleanUser.FinishInsert(0)

	auditParams["username"] = cleanUser.Username
	recordManageAuditFor(c, cleanUser.Id, "user.create", auditParams)
	c.JSON(http.StatusOK, gin.H{
		"success": true,
		"message": "",
	})
	return
}

func updateAdminPermissionsForUserInTx(c *gin.Context, tx *gorm.DB, userID int, userRole int, permissions map[string]map[string]bool) (bool, error) {
	if permissions == nil {
		if userRole < common.RoleAdminUser && c.GetInt("role") == common.RoleRootUser {
			recordAdminPermissionChangeAudit(c, userID, nil)
			return true, authz.ClearUserAuthorizationInTx(tx, userID)
		}
		return false, nil
	}
	if c.GetInt("role") != common.RoleRootUser {
		return false, fmt.Errorf("only root can update admin permissions")
	}
	if userRole < common.RoleAdminUser {
		recordAdminPermissionChangeAudit(c, userID, nil)
		return true, authz.ClearUserAuthorizationInTx(tx, userID)
	}
	recordAdminPermissionChangeAudit(c, userID, permissions)
	return true, authz.SetUserPermissionsInTx(tx, userID, permissions)
}

// recordAdminPermissionChangeAudit 记录「管理员权限被授予/收回」的差异明细。
//
// spec 253：权限拆分后可分配粒度很细，必须能追溯到「谁在什么时候把哪一项
// 授予了谁 / 从谁身上收回」，因此这里按动作级差异写审计（只记变化项）。
func recordAdminPermissionChangeAudit(c *gin.Context, userID int, desired map[string]map[string]bool) {
	before := authz.ExplicitUserPermissions(userID)
	granted := make(map[string][]string)
	revoked := make(map[string][]string)
	collect := func(matrix map[string]map[string]bool, list func(string, string)) {
		for resource, actions := range matrix {
			for action, allowed := range actions {
				if !allowed {
					continue
				}
				if !desired[resource][action] {
					list(resource, action)
				}
			}
		}
	}
	// 收回：原本有、现在没有
	collect(before, func(resource, action string) {
		revoked[resource] = append(revoked[resource], action)
	})
	// 授予：现在有、原本没有
	collect(desired, func(resource, action string) {
		if !before[resource][action] {
			granted[resource] = append(granted[resource], action)
		}
	})
	if len(granted) == 0 && len(revoked) == 0 {
		return
	}
	recordManageAuditFor(c, userID, "user.permissions_update", map[string]any{
		"granted": granted,
		"revoked": revoked,
	})
}

type ManageRequest struct {
	Id     int    `json:"id"`
	Action string `json:"action"`
	Value  int    `json:"value"`
	Mode   string `json:"mode"`
}

// ManageUser Only admin user can do this
func ManageUser(c *gin.Context) {
	var req ManageRequest
	err := common.DecodeJson(c.Request.Body, &req)

	if err != nil {
		common.ApiErrorT(c, "Invalid parameters")
		return
	}
	// spec 339：每个 action 都显式判定自己的权限。
	// add_quota 由 manageUserQuota 内部校验 user.quota_write 并写审计（失败
	// 尝试也要记审计），所以这里不抢先返回；其余 action 在此一次性判清。
	var permission authz.Permission
	switch req.Action {
	case "add_quota":
		manageUserQuota(c, req)
		return
	case "add_lottery":
		manageUserLottery(c, req)
		return
	case "get_lottery":
		chances, _ := model.CountAvailableChances(req.Id)
		c.JSON(http.StatusOK, gin.H{"success": true, "message": "", "data": gin.H{"chances": chances}})
		return
	case "delete":
		permission = authz.UserDelete
	case "promote", "demote":
		permission = authz.UserRoleManage
	case "disable", "enable":
		permission = authz.UserStatusWrite
	default:
		common.ApiErrorT(c, "Invalid parameters")
		return
	}
	if !authz.Can(c.GetInt("id"), c.GetInt("role"), permission) {
		common.ApiErrorT(c, "Unauthorized, insufficient privileges")
		return
	}
	user := model.User{
		Id: req.Id,
	}
	// Fill attributes
	model.DB.Unscoped().Where(&user).First(&user)
	if user.Id == 0 {
		common.ApiErrorT(c, "User does not exist")
		return
	}
	myRole := c.GetInt("role")
	if !canManageTargetRole(myRole, user.Role) {
		common.ApiErrorT(c, "No permission to update users of same or higher permission level")
		return
	}
	switch req.Action {
	case "disable":
		if user.Role == common.RoleRootUser {
			common.ApiErrorT(c, "Cannot disable super administrator user")
			return
		}
		user.Status = common.UserStatusDisabled
	case "enable":
		user.Status = common.UserStatusEnabled
	case "delete":
		if user.Role == common.RoleRootUser {
			common.ApiErrorT(c, "Cannot delete super administrator account")
			return
		}
		authorization := requireAdminUserProof(c, service.VerificationScopeAdminUserDelete, service.AdminUserContext{UserID: user.Id})
		if authorization == nil {
			return
		}
		revokedAccessTokens, err := user.Delete()
		if err != nil {
			common.ApiError(c, err)
			return
		}
		// 删除用户后，强制清理 Redis 中所有该用户令牌的缓存，
		// 避免已缓存的令牌在 TTL 过期前仍能通过 TokenAuth 校验。
		if err := model.InvalidateUserTokensCache(user.Id); err != nil {
			common.SysLog(common.LogText("failed to invalidate tokens cache for user %d: %s", user.Id, err.Error()))
		}
		recordManageAuditFor(c, user.Id, "user.manage", map[string]any{
			"action":                req.Action,
			"username":              user.Username,
			"id":                    user.Id,
			"verification_method":   authorization.Method,
			"revoked_access_tokens": revokedAccessTokens,
		})
		c.JSON(http.StatusOK, gin.H{
			"success": true,
			"message": "",
		})
		return
	case "promote":
		if myRole != common.RoleRootUser {
			common.ApiErrorT(c, "Regular administrators cannot promote other users to administrator")
			return
		}
		if user.Role >= common.RoleAdminUser {
			common.ApiErrorT(c, "This user is already an administrator")
			return
		}
		user.Role = common.RoleAdminUser
	case "demote":
		if user.Role == common.RoleRootUser {
			common.ApiErrorT(c, "Cannot demote super administrator user")
			return
		}
		if user.Role == common.RoleCommonUser {
			common.ApiErrorT(c, "This user is already a common user")
			return
		}
		user.Role = common.RoleCommonUser
	default:
		common.ApiErrorT(c, "Invalid parameters")
		return
	}

	authorization := requireAdminUserProof(c, service.VerificationScopeAdminUserManage, service.AdminUserManageContext{UserID: user.Id, Action: req.Action})
	if authorization == nil {
		return
	}
	// access_v2：disable/enable 必须走唯一写入口，保证令牌/会话/台账/审计
	// 严格对称、缓存即时失效；不能再 user.Update(false) 旁路只改 users.status。
	if req.Action == "disable" || req.Action == "enable" {
		action := model.AccessDisable
		if req.Action == "enable" {
			action = model.AccessEnable
		}
		// 用户管理页没有「封禁原因」字段，且 users.remark 是管理员备注
		// （可能写着「VIP 勿封」）。KeepRemark 让两个方向都不碰备注，
		// 台账/审计记的是空的决策原因，不把备注误当封禁理由。
		if _, err := model.ApplyAccessDecision(model.AccessDecision{
			UserID: user.Id, ActorID: c.GetInt("id"), Action: action,
			KeepRemark: true, Source: "user_manage", RuleID: req.Action,
		}); err != nil {
			common.ApiError(c, err)
			return
		}
	} else if req.Action == "demote" {
		if err := model.DB.Transaction(func(tx *gorm.DB) error {
			if err := user.UpdateWithTx(tx, false); err != nil {
				return err
			}
			return authz.ClearUserAuthorizationInTx(tx, user.Id)
		}); err != nil {
			common.ApiError(c, err)
			return
		}
		model.BumpSyncTopic(model.SyncTopicAuthz)
		if err := authz.ReloadPolicy(); err != nil {
			common.ApiError(c, err)
			return
		}
		if err := model.PublishUserAuthCache(user.Id); err != nil {
			common.ApiError(c, err)
			return
		}
		if _, err := model.RevokeAllUserSessions(user.Id, "admin_demote"); err != nil {
			common.ApiError(c, err)
			return
		}
	} else {
		if err := user.Update(false); err != nil {
			common.ApiError(c, err)
			return
		}
	}
	// access_v2：禁用用户不再连带落任何标识拦截（共享出口误封的根因）。
	// Update/UpdateWithTx has already published the new user hash and revoked
	// browser sessions exactly once. Only PAT/relay token caches still need an
	// explicit invalidation; deleting the user hash here would discard the
	// freshly published auth-version floor.
	if err := model.InvalidateUserTokensCache(user.Id); err != nil {
		common.SysLog(common.LogText("failed to invalidate tokens cache for user %d: %s", user.Id, err.Error()))
	}
	recordManageAuditFor(c, user.Id, "user.manage", map[string]any{
		"action":              req.Action,
		"username":            user.Username,
		"id":                  user.Id,
		"verification_method": authorization.Method,
	})
	clearUser := model.User{
		Role:   user.Role,
		Status: user.Status,
	}
	c.JSON(http.StatusOK, gin.H{
		"success": true,
		"message": "",
		"data":    clearUser,
	})
	return
}

type topUpRequest struct {
	Key string `json:"key"`
}

var topUpLocks sync.Map
var topUpCreateLock sync.Mutex

type topUpTryLock struct {
	ch chan struct{}
}

func newTopUpTryLock() *topUpTryLock {
	return &topUpTryLock{ch: make(chan struct{}, 1)}
}

func (l *topUpTryLock) TryLock() bool {
	select {
	case l.ch <- struct{}{}:
		return true
	default:
		return false
	}
}

func (l *topUpTryLock) Unlock() {
	select {
	case <-l.ch:
	default:
	}
}

func getTopUpLock(userID int) *topUpTryLock {
	if v, ok := topUpLocks.Load(userID); ok {
		return v.(*topUpTryLock)
	}
	topUpCreateLock.Lock()
	defer topUpCreateLock.Unlock()
	if v, ok := topUpLocks.Load(userID); ok {
		return v.(*topUpTryLock)
	}
	l := newTopUpTryLock()
	topUpLocks.Store(userID, l)
	return l
}

func TopUp(c *gin.Context) {
	if !operation_setting.IsPaymentComplianceConfirmed() {
		common.ApiErrorT(c, "Payment, redemption, subscription, and invitation reward features are disabled. The administrator must confirm compliance terms before enabling them.")
		return
	}

	id := c.GetInt("id")
	lock := getTopUpLock(id)
	if !lock.TryLock() {
		common.ApiErrorT(c, "Top-up is processing, please try again later")
		return
	}
	defer lock.Unlock()
	req := topUpRequest{}
	err := c.ShouldBindJSON(&req)
	if err != nil {
		common.ApiError(c, err)
		return
	}
	quota, err := model.Redeem(req.Key, id)
	if err != nil {
		// 不向用户暴露兑换失败的细分原因，避免攻击者根据错误类型判断兑换码状态。
		common.ApiErrorT(c, "Redemption failed, please try again later")
		// spec 067 批次 C（#25）：兑换码等价于钱，绝不写进日志。
		logger.LogError(c, common.LogText("failed to redeem key for user %d: %s", id, err.Error()))
		return
	}
	c.JSON(http.StatusOK, gin.H{
		"success": true,
		"message": "",
		"data":    quota,
	})
}

type UpdateUserSettingRequest struct {
	QuotaWarningType                 string  `json:"notify_type"`
	QuotaWarningThreshold            float64 `json:"quota_warning_threshold"`
	QuotaWarningEnabled              *bool   `json:"quota_warning_enabled,omitempty"`
	WebhookUrl                       string  `json:"webhook_url,omitempty"`
	WebhookSecret                    string  `json:"webhook_secret,omitempty"`
	NotificationEmail                string  `json:"notification_email,omitempty"`
	BarkUrl                          string  `json:"bark_url,omitempty"`
	GotifyUrl                        string  `json:"gotify_url,omitempty"`
	GotifyToken                      string  `json:"gotify_token,omitempty"`
	GotifyPriority                   int     `json:"gotify_priority,omitempty"`
	UpstreamModelUpdateNotifyEnabled *bool   `json:"upstream_model_update_notify_enabled,omitempty"`
	ChannelNotifyEnabled             *bool   `json:"channel_notify_enabled,omitempty"`
	AcceptUnsetModelRatioModel       bool    `json:"accept_unset_model_ratio_model"`
	RecordIpLog                      bool    `json:"record_ip_log"`
}

func UpdateUserSetting(c *gin.Context) {
	var req UpdateUserSettingRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		common.ApiErrorT(c, "Invalid parameters")
		return
	}

	// 验证预警类型
	if req.QuotaWarningType != dto.NotifyTypeEmail && req.QuotaWarningType != dto.NotifyTypeWebhook && req.QuotaWarningType != dto.NotifyTypeBark && req.QuotaWarningType != dto.NotifyTypeGotify {
		common.ApiErrorT(c, "Invalid warning type")
		return
	}

	// 验证预警阈值，0 表示使用系统默认阈值
	if req.QuotaWarningThreshold < 0 {
		common.ApiErrorT(c, "Reminder threshold cannot be negative")
		return
	}

	// 如果是webhook类型,验证webhook地址
	if req.QuotaWarningType == dto.NotifyTypeWebhook {
		if req.WebhookUrl == "" {
			common.ApiErrorT(c, "Webhook URL cannot be empty")
			return
		}
		// 验证URL格式
		if _, err := url.ParseRequestURI(req.WebhookUrl); err != nil {
			common.ApiErrorT(c, "Invalid Webhook URL")
			return
		}
	}

	// 如果是邮件类型，验证邮箱地址
	if req.QuotaWarningType == dto.NotifyTypeEmail && req.NotificationEmail != "" {
		// 验证邮箱格式
		if !strings.Contains(req.NotificationEmail, "@") {
			common.ApiErrorT(c, "Invalid email address")
			return
		}
	}

	// 如果是Bark类型，验证Bark URL
	if req.QuotaWarningType == dto.NotifyTypeBark {
		if req.BarkUrl == "" {
			common.ApiErrorT(c, "Bark push URL cannot be empty")
			return
		}
		// 验证URL格式
		if _, err := url.ParseRequestURI(req.BarkUrl); err != nil {
			common.ApiErrorT(c, "Invalid Bark push URL")
			return
		}
		// 检查是否是HTTP或HTTPS
		if !strings.HasPrefix(req.BarkUrl, "https://") && !strings.HasPrefix(req.BarkUrl, "http://") {
			common.ApiErrorT(c, "URL must start with http:// or https://")
			return
		}
	}

	// 如果是Gotify类型，验证Gotify URL和Token
	if req.QuotaWarningType == dto.NotifyTypeGotify {
		if req.GotifyUrl == "" {
			common.ApiErrorT(c, "Gotify server URL cannot be empty")
			return
		}
		if req.GotifyToken == "" {
			common.ApiErrorT(c, "Gotify token cannot be empty")
			return
		}
		// 验证URL格式
		if _, err := url.ParseRequestURI(req.GotifyUrl); err != nil {
			common.ApiErrorT(c, "Invalid Gotify server URL")
			return
		}
		// 检查是否是HTTP或HTTPS
		if !strings.HasPrefix(req.GotifyUrl, "https://") && !strings.HasPrefix(req.GotifyUrl, "http://") {
			common.ApiErrorT(c, "URL must start with http:// or https://")
			return
		}
	}

	userId := c.GetInt("id")
	user, err := model.GetUserById(userId, true)
	if err != nil {
		common.ApiError(c, err)
		return
	}
	// 从已保存的设置出发，语言、侧边栏、扣费策略等不由此表单管理的字段保持不变；
	// 请求未携带的开关也保持原值
	settings := user.GetSetting()
	settings.NotifyType = req.QuotaWarningType
	settings.QuotaWarningThreshold = req.QuotaWarningThreshold
	settings.AcceptUnsetRatioModel = req.AcceptUnsetModelRatioModel
	settings.RecordIpLog = req.RecordIpLog
	if req.QuotaWarningEnabled != nil {
		settings.QuotaWarningEnabled = req.QuotaWarningEnabled
	}
	if user.Role >= common.RoleAdminUser {
		if req.UpstreamModelUpdateNotifyEnabled != nil {
			settings.UpstreamModelUpdateNotifyEnabled = *req.UpstreamModelUpdateNotifyEnabled
		}
		if req.ChannelNotifyEnabled != nil {
			settings.ChannelNotifyEnabled = req.ChannelNotifyEnabled
		}
	}

	// 只保留所选通知方式的配置，其他方式的配置清空
	settings.WebhookUrl, settings.WebhookSecret = "", ""
	settings.NotificationEmail = ""
	settings.BarkUrl = ""
	settings.GotifyUrl, settings.GotifyToken, settings.GotifyPriority = "", "", 0
	switch req.QuotaWarningType {
	case dto.NotifyTypeWebhook:
		settings.WebhookUrl = req.WebhookUrl
		settings.WebhookSecret = req.WebhookSecret
	case dto.NotifyTypeEmail:
		settings.NotificationEmail = req.NotificationEmail
	case dto.NotifyTypeBark:
		settings.BarkUrl = req.BarkUrl
	case dto.NotifyTypeGotify:
		settings.GotifyUrl = req.GotifyUrl
		settings.GotifyToken = req.GotifyToken
		// Gotify优先级范围0-10，超出范围则使用默认值5
		if req.GotifyPriority < 0 || req.GotifyPriority > 10 {
			settings.GotifyPriority = 5
		} else {
			settings.GotifyPriority = req.GotifyPriority
		}
	}

	// 更新用户设置
	if err := model.UpdateUserSetting(user.Id, settings); err != nil {
		common.ApiErrorT(c, "Update failed")
		return
	}

	common.ApiSuccessT(c, "Settings updated", nil)
}

// GetUserQuotaComposition 返回当前用户余额构成（spec 329）。
//
// 口径：
//   - permanent_quota：不会被回收的额度（充值、管理端调整等）
//   - expiring_quota：仍在有效期内的签到奖励批次总额
//   - total_quota：两者之和，等于 users.quota（前端显示的余额）
//   - earliest_expires_at：最近一批的到期时刻，0 表示没有限时额度
//
// 读取前先做一次惰性对账，保证「限时额度 ≤ 总余额」，避免用户消费后展示不一致。
func GetUserQuotaComposition(c *gin.Context) {
	userId := c.GetInt("id")
	_ = model.DB.Transaction(func(tx *gorm.DB) error {
		return model.ReconcileQuotaGrants(tx, userId)
	})
	user, err := model.GetUserCache(userId)
	if err != nil {
		common.ApiError(c, err)
		return
	}
	total, earliest, err := model.ActiveQuotaGrantSummary(userId)
	if err != nil {
		common.ApiError(c, err)
		return
	}
	grants, err := model.ListActiveQuotaGrants(userId)
	if err != nil {
		common.ApiError(c, err)
		return
	}
	permanent := int64(user.Quota) - total
	if permanent < 0 {
		permanent = 0
	}
	items := make([]gin.H, 0, len(grants))
	for _, grant := range grants {
		items = append(items, gin.H{
			"source":     grant.Source,
			"remaining":  grant.Remaining,
			"granted_at": grant.GrantedAt,
			"expires_at": grant.ExpiresAt,
		})
	}
	common.ApiSuccess(c, gin.H{
		"permanent_quota":     permanent,
		"expiring_quota":      total,
		"total_quota":         user.Quota,
		"earliest_expires_at": earliest,
		"grants":              items,
	})
}

// manageUserLottery 管理端调整用户可用抽奖次数（add/subtract/override）。
// 复用 user.quota_write 权限与「不能给自己发放」硬约束，写审计。
func manageUserLottery(c *gin.Context, req ManageRequest) {
	action := "generic"
	params := model.AuditFields{
		"target_user_id":    req.Id,
		"mode":              req.Mode,
		"requested_chances": req.Value,
	}
	switch req.Mode {
	case "add":
		action = "user.lottery_add"
	case "subtract":
		action = "user.lottery_subtract"
	case "override":
		action = "user.lottery_override"
	default:
		params["action"] = "add_lottery"
		params["method"] = c.Request.Method
		params["route"] = c.FullPath()
	}
	success := false
	defer func() {
		content := auditContentEN(action, params)
		if !success {
			content = "Failed user lottery chance adjustment"
		}
		model.RecordOperationAuditLog(c.GetInt("id"), c.GetInt("role"), content, c.ClientIP(), action, params,
			auditOperatorInfo(c), &model.AuditRequestInfo{
				Method: c.Request.Method, Route: c.FullPath(), Status: c.Writer.Status(), Success: success,
			}, c)
		markAuditLogged(c)
	}()

	if authz.SelfGrantBlocked(c, req.Id) {
		params["failure_reason"] = "self_grant_blocked"
		common.ApiErrorMsg(c, authz.SelfGrantMessage())
		return
	}
	if !authz.Can(c.GetInt("id"), c.GetInt("role"), authz.UserQuotaWrite) {
		params["failure_reason"] = "permission_denied"
		common.ApiErrorT(c, "Unauthorized, insufficient privileges")
		return
	}

	before, _ := model.CountAvailableChances(req.Id)
	after, err := model.AdjustUserChances(req.Id, req.Mode, req.Value)
	if err != nil {
		params["failure_reason"] = "database_error"
		common.ApiError(c, err)
		return
	}
	params["from"] = before
	params["to"] = after
	success = true
	c.JSON(http.StatusOK, gin.H{"success": true, "message": "", "data": gin.H{
		"chances": after,
	}})
}
