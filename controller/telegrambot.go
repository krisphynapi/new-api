package controller

import (
	"crypto/subtle"
	"errors"
	"net/http"
	"strconv"
	"strings"
	"time"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/model"
	"github.com/QuantumNous/new-api/setting/operation_setting"

	"github.com/gin-gonic/gin"
)

// ---------------------------------------------------------------- 网页端（UserAuth）

// GetTelegramBindStatus 返回当前用户是否已绑定 Telegram。
func GetTelegramBindStatus(c *gin.Context) {
	userId := c.GetInt("id")
	u, err := model.GetUserById(userId, true)
	if err != nil {
		common.ApiError(c, err)
		return
	}
	bound := u.TelegramId != ""
	masked := ""
	if bound && len(u.TelegramId) >= 4 {
		masked = "****" + u.TelegramId[len(u.TelegramId)-4:]
	}
	common.ApiSuccess(c, gin.H{
		"bound":         bound,
		"telegram_mask": masked,
	})
}

// CreateTelegramBindCode 生成一次性绑定码，用户在 Telegram 机器人里 /bind 核销。
func CreateTelegramBindCode(c *gin.Context) {
	userId := c.GetInt("id")
	u, err := model.GetUserById(userId, true)
	if err != nil {
		common.ApiError(c, err)
		return
	}
	if u.TelegramId != "" {
		common.ApiErrorMsg(c, "该账号已绑定 Telegram，请先解绑")
		return
	}
	code, expiresAt, err := model.IssueTelegramBindCode(userId)
	if err != nil {
		common.ApiError(c, err)
		return
	}
	botUsername := model.TelegramBotUsername()
	deepLink := ""
	if botUsername != "" {
		deepLink = "https://t.me/" + botUsername + "?start=bind_" + code
	}
	common.ApiSuccess(c, gin.H{
		"code":         code,
		"expires_at":   expiresAt,
		"command":      "/bind " + code,
		"deep_link":    deepLink,
		"bot_username": botUsername,
	})
}

// ---------------------------------------------------------------- 机器人端（X-Bot-Token）

func telegramBotGuard(c *gin.Context) bool {
	if !model.TelegramBotEnabled() {
		c.JSON(http.StatusServiceUnavailable, gin.H{"success": false, "message": "Telegram 机器人接口未启用"})
		return false
	}
	token := strings.TrimSpace(c.GetHeader("X-Bot-Token"))
	expected := model.TelegramBotToken()
	if token == "" || expected == "" || subtle.ConstantTimeCompare([]byte(token), []byte(expected)) != 1 {
		c.JSON(http.StatusForbidden, gin.H{"success": false, "message": "内部密钥不对"})
		return false
	}
	return true
}

func telegramBindErrorMessage(err error) string {
	switch {
	case errors.Is(err, model.ErrBindCodeInvalid):
		return "绑定码无效"
	case errors.Is(err, model.ErrBindCodeUsed):
		return "绑定码已使用"
	case errors.Is(err, model.ErrBindCodeExpired):
		return "绑定码已过期"
	case errors.Is(err, model.ErrIdentityAlreadyBound):
		return "该 Telegram 已绑定其他账号，请先解绑"
	case errors.Is(err, model.ErrIdentityAccountDifferent):
		return "该账号已绑定其他 Telegram，请先解绑"
	case errors.Is(err, model.ErrInvalidIdentitySubject):
		return "Telegram 用户 ID 格式不正确（需为纯数字）"
	default:
		return err.Error()
	}
}

// TelegramBotBind 机器人核销绑定码：{code, subject}，subject 必须是 Telegram 数字用户 ID。
func TelegramBotBind(c *gin.Context) {
	if !telegramBotGuard(c) {
		return
	}
	var req struct {
		Code    string `json:"code"`
		Subject string `json:"subject"`
	}
	if err := common.DecodeJson(c.Request.Body, &req); err != nil {
		common.ApiErrorMsg(c, "参数解析失败")
		return
	}
	userId, err := model.ConsumeTelegramBindCode(req.Code, req.Subject)
	if err != nil {
		common.ApiErrorMsg(c, telegramBindErrorMessage(err))
		return
	}
	model.RecordLog(userId, model.LogTypeSystem, common.NewMessage("Telegram 机器人完成账号绑定"))
	common.ApiSuccess(c, gin.H{"user_id": userId})
}

func userHasOtherLoginMethod(u *model.User) bool {
	if u == nil {
		return false
	}
	return u.Password != "" || u.GitHubId != "" || u.DiscordId != "" || u.OidcId != "" ||
		u.WeChatId != "" || u.LinuxDOId != "" || u.QQId != ""
}

// TelegramBotUnbind 机器人解绑：{subject} 或 {user_id}。
func TelegramBotUnbind(c *gin.Context) {
	if !telegramBotGuard(c) {
		return
	}
	var req struct {
		Subject string `json:"subject"`
		UserId  int    `json:"user_id"`
	}
	_ = common.DecodeJson(c.Request.Body, &req)

	var target *model.User
	if req.UserId > 0 {
		target, _ = model.GetUserById(req.UserId, true)
	} else if strings.TrimSpace(req.Subject) != "" {
		target, _ = model.GetUserByIdentity(model.IdentityProviderTelegram, req.Subject)
	}
	if target != nil && !userHasOtherLoginMethod(target) {
		common.ApiSuccess(c, gin.H{
			"success": false,
			"reason":  "last_login_method",
			"message": "这是账号唯一的登录方式，请先在网页绑定其他登录方式后再解绑",
		})
		return
	}
	if err := model.ClearTelegramBind(req.UserId, req.Subject); err != nil {
		common.ApiErrorMsg(c, telegramBindErrorMessage(err))
		return
	}
	common.ApiSuccess(c, gin.H{"ok": true})
}

// TelegramBotLookup 机器人按 Telegram 用户 ID 查绑定：?subject=。
func TelegramBotLookup(c *gin.Context) {
	if !telegramBotGuard(c) {
		return
	}
	subject := c.Query("subject")
	u, err := model.GetUserByIdentity(model.IdentityProviderTelegram, subject)
	if err != nil {
		common.ApiSuccess(c, gin.H{"bound": false})
		return
	}
	common.ApiSuccess(c, gin.H{
		"bound":    true,
		"user_id":  u.Id,
		"username": u.Username,
		"group":    u.Group,
		"quota":    quotaToClover(int64(u.Quota)),
	})
}

// TelegramBotCheckin 机器人替绑定的 Telegram 用户签到：{subject} 或 {user_id}。
func TelegramBotCheckin(c *gin.Context) {
	if !telegramBotGuard(c) {
		return
	}
	if !operation_setting.IsCheckinEnabled() {
		common.ApiSuccess(c, gin.H{"success": false, "reason": "checkin_disabled", "message": "签到功能未启用"})
		return
	}
	if !operation_setting.IsCheckinTelegramBotEnabled() {
		common.ApiSuccess(c, gin.H{"success": false, "reason": "channel_disabled", "message": "Telegram 机器人签到未启用"})
		return
	}
	var req struct {
		Subject string `json:"subject"`
		UserId  int    `json:"user_id"`
	}
	_ = common.DecodeJson(c.Request.Body, &req)

	userId := req.UserId
	if userId <= 0 {
		u, err := model.GetUserByIdentity(model.IdentityProviderTelegram, req.Subject)
		if err != nil {
			common.ApiSuccess(c, gin.H{"success": false, "reason": "not_bound", "message": "该 Telegram 尚未绑定账号"})
			return
		}
		userId = u.Id
	} else {
		if _, err := model.GetUserById(userId, false); err != nil {
			common.ApiSuccess(c, gin.H{"success": false, "reason": "no_user", "message": "用户不存在"})
			return
		}
	}

	ck, err := model.UserCheckin(userId)
	if err != nil {
		reason := "checkin_failed"
		msg := err.Error()
		var existing model.Checkin
		if err.Error() == "签到功能未启用" {
			reason = "checkin_disabled"
		} else if err.Error() == "今日已签到" {
			reason = "already_checked_in"
			_ = model.DB.Where("user_id = ? AND checkin_date = ?", userId, time.Now().Format("2006-01-02")).First(&existing).Error
		}
		common.ApiSuccess(c, gin.H{
			"success":       false,
			"reason":        reason,
			"message":       msg,
			"user_id":       userId,
			"checkin_date":  existing.CheckinDate,
			"quota_awarded": quotaToClover(int64(existing.QuotaAwarded)),
		})
		return
	}
	model.RecordLog(userId, model.LogTypeSystem, common.NewMessage("Telegram 机器人代签到，获得额度 "+strconv.FormatFloat(quotaToClover(int64(ck.QuotaAwarded)), 'f', -1, 64)+" 🍀"))
	u, _ := model.GetUserById(userId, false)
	quota := 0
	if u != nil {
		quota = u.Quota
	}
	expiresAt := int64(0)
	permanent := operation_setting.GetCheckinExpireHours() <= 0
	if !permanent {
		expiresAt = ck.CreatedAt + int64(operation_setting.GetCheckinExpireHours())*3600
	}
	common.ApiSuccess(c, gin.H{
		"success":                   true,
		"reason":                    "checked_in",
		"user_id":                   userId,
		"quota_awarded":             quotaToClover(int64(ck.QuotaAwarded)),
		"checkin_date":              ck.CheckinDate,
		"quota_now":                 quotaToClover(int64(quota)),
		"reward_expires_at":         expiresAt,
		"reward_expires_in_seconds": max(int64(0), expiresAt-time.Now().Unix()),
		"reward_permanent":          permanent,
	})
}

// TelegramBotCheckinStatus returns monthly check-in history and active reward expiry data.
func TelegramBotCheckinStatus(c *gin.Context) {
	if !telegramBotGuard(c) {
		return
	}
	if !operation_setting.GetCheckinSetting().Enabled {
		common.ApiSuccess(c, gin.H{"success": false, "reason": "checkin_disabled", "message": "签到功能未启用"})
		return
	}
	subject := strings.TrimSpace(c.Query("subject"))
	user, err := model.GetUserByIdentity(model.IdentityProviderTelegram, subject)
	if subject == "" || err != nil {
		common.ApiSuccess(c, gin.H{"success": false, "reason": "not_bound", "message": "该 Telegram 尚未绑定账号"})
		return
	}
	month := c.DefaultQuery("month", time.Now().Format("2006-01"))
	monthStart, err := time.Parse("2006-01", month)
	if err != nil || monthStart.Format("2006-01") != month {
		common.ApiSuccess(c, gin.H{"success": false, "reason": "invalid_month", "message": "月份格式应为 YYYY-MM"})
		return
	}
	stats, err := model.GetUserCheckinStats(user.Id, month)
	if err != nil {
		common.ApiSuccess(c, gin.H{"success": false, "reason": "checkin_failed", "message": err.Error()})
		return
	}
	startDate := monthStart.Format("2006-01-02")
	endDate := monthStart.AddDate(0, 1, -1).Format("2006-01-02")
	records, err := model.GetUserCheckinRecords(user.Id, startDate, endDate)
	if err != nil {
		common.ApiSuccess(c, gin.H{"success": false, "reason": "checkin_failed", "message": err.Error()})
		return
	}
	grants, err := model.ListActiveQuotaGrants(user.Id)
	if err != nil {
		grants = nil
	}
	now := time.Now().Unix()
	activeGrants := grants[:0]
	for _, grant := range grants {
		if grant.ExpiresAt == 0 || grant.ExpiresAt > now {
			activeGrants = append(activeGrants, grant)
		}
	}
	grants = activeGrants
	var limitedTotal, earliestExpiresAt int64
	for _, grant := range grants {
		limitedTotal += grant.Remaining
		if earliestExpiresAt == 0 || grant.ExpiresAt < earliestExpiresAt {
			earliestExpiresAt = grant.ExpiresAt
		}
	}
	today := time.Now().Format("2006-01-02")
	monthRecords := make([]gin.H, 0, len(records))
	var totalQuota int64
	for _, record := range records {
		monthRecords = append(monthRecords, gin.H{"checkin_date": record.CheckinDate, "quota_awarded": quotaToClover(int64(record.QuotaAwarded))})
	}
	var totalCheckins int64
	_ = model.DB.Model(&model.Checkin{}).Where("user_id = ?", user.Id).Count(&totalCheckins).Error
	_ = model.DB.Model(&model.Checkin{}).Where("user_id = ?", user.Id).Select("COALESCE(SUM(quota_awarded), 0)").Scan(&totalQuota).Error
	limitedGrants := make([]gin.H, 0, len(grants))
	for _, grant := range grants {
		limitedGrants = append(limitedGrants, gin.H{"amount": quotaToClover(grant.Amount), "remaining": quotaToClover(grant.Remaining), "granted_at": grant.GrantedAt, "expires_at": grant.ExpiresAt, "source": grant.Source})
	}
	quota := user.Quota
	common.ApiSuccess(c, gin.H{
		"user_id": user.Id, "subject": subject,
		"checked_in_today": stats["checked_in_today"], "checkin_date_today": today,
		"month": month, "month_records": monthRecords,
		"total_checkins": totalCheckins, "total_quota_awarded": quotaToClover(totalQuota), "quota_now": quotaToClover(int64(quota)),
		"reward_permanent":    operation_setting.GetCheckinExpireHours() <= 0,
		"limited_quota_total": quotaToClover(limitedTotal), "earliest_expires_at": earliestExpiresAt,
		"limited_grants": limitedGrants,
	})
}

// ---------------------------------------------------------------- 管理员

// TelegramAdminList 管理员分页查看 Telegram 绑定情况：?keyword=。
func TelegramAdminList(c *gin.Context) {
	keyword := c.Query("keyword")
	includeUnbound := c.Query("include_unbound") == "true"
	page, _ := strconv.Atoi(c.DefaultQuery("p", "1"))
	if page < 1 {
		page = 1
	}
	size, _ := strconv.Atoi(c.DefaultQuery("page_size", "20"))
	if size < 1 || size > 100 {
		size = 20
	}
	var users []model.User
	q := model.DB.Model(&model.User{})
	if !includeUnbound {
		q = q.Where("COALESCE(TRIM(telegram_id), '') <> ''")
	} else {
		q = q.Where("COALESCE(TRIM(telegram_id), '') = ''")
	}
	if keyword != "" {
		like := "%" + keyword + "%"
		q = q.Where("(username LIKE ? OR email LIKE ? OR telegram_id LIKE ?)", like, like, like)
	}
	var total int64
	q.Count(&total)
	if err := q.Order("id DESC").Limit(size).Offset((page - 1) * size).Find(&users).Error; err != nil {
		common.ApiError(c, err)
		return
	}
	items := make([]gin.H, 0, len(users))
	for i := range users {
		u := &users[i]
		items = append(items, gin.H{
			"id":          u.Id,
			"username":    u.Username,
			"email":       u.Email,
			"telegram_id": u.TelegramId,
			"group":       u.Group,
			"status":      u.Status,
		})
	}
	today := time.Now().Format("2006-01-02")
	var boundTotal, todayChecked int64
	model.DB.Model(&model.User{}).Where("COALESCE(TRIM(telegram_id), '') <> ''").Count(&boundTotal)
	model.DB.Model(&model.User{}).Joins("JOIN checkins ON checkins.user_id = users.id").Where("COALESCE(TRIM(users.telegram_id), '') <> '' AND checkins.checkin_date = ?", today).Distinct("users.id").Count(&todayChecked)
	rate := float64(0)
	if boundTotal > 0 {
		rate = float64(todayChecked) * 100 / float64(boundTotal)
	}
	common.ApiSuccess(c, gin.H{
		"items": items, "total": total, "page": page, "page_size": size,
		"stats": gin.H{"bound_total": boundTotal, "today_checked_in": todayChecked, "today_checkin_rate": rate},
	})
}

// TelegramAdminSet 管理员为某用户设置/修改 Telegram 绑定：{user_id, telegram_id}。
func TelegramAdminSet(c *gin.Context) {
	var req struct {
		UserId     int    `json:"user_id"`
		TelegramId string `json:"telegram_id"`
		Subject    string `json:"subject"`
	}
	if err := common.DecodeJson(c.Request.Body, &req); err != nil || req.UserId <= 0 {
		common.ApiErrorMsg(c, "参数无效")
		return
	}
	subject := strings.TrimSpace(req.TelegramId)
	if subject == "" {
		subject = strings.TrimSpace(req.Subject)
	}
	if _, err := model.GetUserById(req.UserId, false); err != nil {
		common.ApiErrorMsg(c, "用户不存在")
		return
	}
	if subject == "" {
		if err := model.ClearTelegramBind(req.UserId, ""); err != nil {
			common.ApiError(c, err)
			return
		}
		common.ApiSuccess(c, gin.H{"ok": true})
		return
	}
	if err := model.SetTelegramBindForAdmin(req.UserId, subject); err != nil {
		common.ApiErrorMsg(c, telegramBindErrorMessage(err))
		return
	}
	model.RecordLog(req.UserId, model.LogTypeSystem, common.NewMessage("管理员修改 Telegram 绑定为 "+subject))
	common.ApiSuccess(c, gin.H{"ok": true})
}

// TelegramAdminClear 管理员解绑某用户 Telegram：{user_id}。
func TelegramAdminClear(c *gin.Context) {
	var req struct {
		UserId int `json:"user_id"`
	}
	_ = common.DecodeJson(c.Request.Body, &req)
	if req.UserId <= 0 {
		common.ApiErrorMsg(c, "参数无效")
		return
	}
	if err := model.ClearTelegramBind(req.UserId, ""); err != nil {
		common.ApiError(c, err)
		return
	}
	model.RecordLog(req.UserId, model.LogTypeSystem, common.NewMessage("管理员解除了 Telegram 绑定"))
	common.ApiSuccess(c, gin.H{"ok": true})
}
