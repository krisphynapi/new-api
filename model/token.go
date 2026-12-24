package model

import (
	"crypto/subtle"
	"errors"
	"fmt"
	"strings"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/setting/operation_setting"
	"github.com/bytedance/gopkg/util/gopool"
	"gorm.io/gorm"
)

type Token struct {
	Id                 int            `json:"id"`
	UserId             int            `json:"user_id" gorm:"index"`
	Key                string         `json:"key" gorm:"type:varchar(128);uniqueIndex"`
	Status             int            `json:"status" gorm:"default:1"`
	Name               string         `json:"name" gorm:"index" `
	CreatedTime        int64          `json:"created_time" gorm:"bigint"`
	AccessedTime       int64          `json:"accessed_time" gorm:"bigint"`
	ExpiredTime        int64          `json:"expired_time" gorm:"bigint;default:-1"` // -1 means never expired
	RemainQuota        int            `json:"remain_quota" gorm:"default:0"`
	UnlimitedQuota     bool           `json:"unlimited_quota"`
	ModelLimitsEnabled bool           `json:"model_limits_enabled"`
	ModelLimits        string         `json:"model_limits" gorm:"type:text"`
	AllowIps           *string        `json:"allow_ips" gorm:"default:''"`
	UsedQuota          int            `json:"used_quota" gorm:"default:0"` // used quota
	Group              string         `json:"group" gorm:"default:''"`
	CrossGroupRetry    bool           `json:"cross_group_retry"` // 跨分组重试，仅auto分组有效
	AutoGroups         string         `json:"-" gorm:"type:text"`
	DeletedAt          gorm.DeletedAt `gorm:"index"`
	// 允许用此令牌查询所属用户的额度；新建令牌默认开启，已有令牌升级后保持关闭
	AllowUserQuotaQuery bool `json:"allow_user_quota_query"`
	// 令牌级协议转换：空串表示不转换；token_protocol_conversion_chat_to_responses 表示
	// 该令牌发来的 /v1/chat/completions 请求会被转成 /v1/responses 上游请求。
	// 只作用于这一个令牌，不影响全局策略与其他令牌。
	ProtocolConversion string `json:"protocol_conversion" gorm:"default:''"`
	// MonitorConfig stores the token auto-disable monitoring rules as JSON.
	// It is serialized through the API as a parsed monitor_config object.
	MonitorConfig        string `json:"-" gorm:"type:text"`
	MonitorTriggeredRule string `json:"monitor_triggered_rule,omitempty" gorm:"type:varchar(64);default:''"`
	MonitorTriggeredAt   int64  `json:"monitor_triggered_at,omitempty" gorm:"bigint;default:0"`
	// MonitorStartedAt records when the key's monitoring was last switched on.
	// The key detail page uses it to show how long the guardian has been active.
	MonitorStartedAt int64  `json:"monitor_started_at,omitempty" gorm:"bigint;default:0"`
	CacheExpiresAt   int64  `json:"-" gorm:"-"`
	CacheMAC         string `json:"-" gorm:"-"`
}

type tokenAutoGroupSettings struct {
	Groups            []string `json:"groups"`
	AllowRiceFallback bool     `json:"allow_rice_fallback,omitempty"`
}

// 令牌级协议转换的可选值。
const (
	TokenProtocolConversionNone           = ""
	TokenProtocolConversionChatToResponse = "chat_to_responses"
)

// 令牌协议转换规则支持的协议取值。
const (
	TokenProtocolChat      = "chat"
	TokenProtocolResponses = "responses"
	TokenProtocolClaude    = "claude"
	TokenProtocolGemini    = "gemini"
)

// TokenProtocolRuleLimit 单个令牌最多允许配置的转换规则条数。
const TokenProtocolRuleLimit = 8

// TokenProtocolRule 单条令牌协议转换规则：入站协议命中 From 时，强制以 To 协议出站。
type TokenProtocolRule struct {
	From string `json:"from"`
	To   string `json:"to"`
}

// IsValidTokenProtocol 校验协议取值。
func IsValidTokenProtocol(p string) bool {
	switch p {
	case TokenProtocolChat, TokenProtocolResponses, TokenProtocolClaude, TokenProtocolGemini:
		return true
	}
	return false
}

// ParseTokenProtocolRules 解析令牌协议转换配置，支持三种形式：
// 空串（不转换）、legacy 单选值 "chat_to_responses"、
// JSON 规则数组 [{"from":"chat","to":"responses"},...]。
// 首条命中规则生效；From==To、非法协议、重复源协议均视为非法配置。
func ParseTokenProtocolRules(v string) ([]TokenProtocolRule, error) {
	trimmed := strings.TrimSpace(v)
	if trimmed == "" {
		return nil, nil
	}
	if trimmed == TokenProtocolConversionChatToResponse {
		return []TokenProtocolRule{{From: TokenProtocolChat, To: TokenProtocolResponses}}, nil
	}
	if !strings.HasPrefix(trimmed, "[") {
		return nil, fmt.Errorf("invalid token protocol conversion config")
	}
	var rules []TokenProtocolRule
	if err := common.Unmarshal([]byte(trimmed), &rules); err != nil {
		return nil, fmt.Errorf("invalid token protocol conversion rules: %w", err)
	}
	if len(rules) == 0 {
		return nil, fmt.Errorf("token protocol conversion rules is empty")
	}
	if len(rules) > TokenProtocolRuleLimit {
		return nil, fmt.Errorf("too many token protocol conversion rules (max %d)", TokenProtocolRuleLimit)
	}
	seen := make(map[string]bool, len(rules))
	for _, rule := range rules {
		if !IsValidTokenProtocol(rule.From) || !IsValidTokenProtocol(rule.To) {
			return nil, fmt.Errorf("invalid protocol in token conversion rules: %q -> %q", rule.From, rule.To)
		}
		if rule.From == rule.To {
			return nil, fmt.Errorf("token conversion rule from equals to: %q", rule.From)
		}
		if seen[rule.From] {
			return nil, fmt.Errorf("duplicate token conversion rule for protocol %q", rule.From)
		}
		seen[rule.From] = true
	}
	return rules, nil
}

// GetTokenProtocolRules 返回该令牌的协议转换规则，非法配置返回 nil。
func (token *Token) GetTokenProtocolRules() []TokenProtocolRule {
	rules, err := ParseTokenProtocolRules(token.ProtocolConversion)
	if err != nil {
		return nil
	}
	return rules
}

// IsValidTokenProtocolConversion 校验令牌协议转换取值：
// 空串、legacy 单选值，或合法的 JSON 规则数组。
func IsValidTokenProtocolConversion(v string) bool {
	switch v {
	case TokenProtocolConversionNone, TokenProtocolConversionChatToResponse:
		return true
	}
	_, err := ParseTokenProtocolRules(v)
	return err == nil
}

func (token *Token) GetAutoGroups() ([]string, error) {
	settings, err := token.getAutoGroupSettings()
	return settings.Groups, err
}

func (token *Token) SetAutoGroups(groups []string) error {
	settings, err := token.getAutoGroupSettings()
	if err != nil {
		return err
	}
	settings.Groups = groups
	return token.setAutoGroupSettings(settings)
}

func (token *Token) GetAllowRiceFallback() (bool, error) {
	settings, err := token.getAutoGroupSettings()
	return settings.AllowRiceFallback, err
}

func (token *Token) SetAllowRiceFallback(allowed bool) error {
	settings, err := token.getAutoGroupSettings()
	if err != nil {
		return err
	}
	settings.AllowRiceFallback = allowed
	return token.setAutoGroupSettings(settings)
}

func (token *Token) getAutoGroupSettings() (tokenAutoGroupSettings, error) {
	value := strings.TrimSpace(token.AutoGroups)
	if value == "" {
		return tokenAutoGroupSettings{}, nil
	}
	if strings.HasPrefix(value, "{") {
		var settings tokenAutoGroupSettings
		if err := common.UnmarshalJsonStr(value, &settings); err != nil {
			return tokenAutoGroupSettings{}, err
		}
		return settings, nil
	}
	var groups []string
	if err := common.UnmarshalJsonStr(value, &groups); err != nil {
		return tokenAutoGroupSettings{}, err
	}
	return tokenAutoGroupSettings{Groups: groups}, nil
}

func (token *Token) setAutoGroupSettings(settings tokenAutoGroupSettings) error {
	if !settings.AllowRiceFallback {
		if len(settings.Groups) == 0 {
			token.AutoGroups = ""
			return nil
		}
		data, err := common.Marshal(settings.Groups)
		if err != nil {
			return err
		}
		token.AutoGroups = string(data)
		return nil
	}
	data, err := common.Marshal(settings)
	if err != nil {
		return err
	}
	token.AutoGroups = string(data)
	return nil
}

func (token *Token) Clean() {
	token.Key = ""
}

func MaskTokenKey(key string) string {
	if key == "" {
		return ""
	}
	if len(key) <= 4 {
		return strings.Repeat("*", len(key))
	}
	if len(key) <= 8 {
		return key[:2] + "****" + key[len(key)-2:]
	}
	return key[:4] + "**********" + key[len(key)-4:]
}

func (token *Token) GetFullKey() string {
	return token.Key
}

func (token *Token) GetMaskedKey() string {
	return MaskTokenKey(token.Key)
}

func (token *Token) GetIpLimits() []string {
	// delete empty spaces
	//split with \n
	ipLimits := make([]string, 0)
	if token.AllowIps == nil {
		return ipLimits
	}
	cleanIps := strings.ReplaceAll(*token.AllowIps, " ", "")
	if cleanIps == "" {
		return ipLimits
	}
	ips := strings.SplitSeq(cleanIps, "\n")
	for ip := range ips {
		ip = strings.TrimSpace(ip)
		ip = strings.ReplaceAll(ip, ",", "")
		if ip != "" {
			ipLimits = append(ipLimits, ip)
		}
	}
	return ipLimits
}

func GetAllUserTokens(userId int, startIdx int, num int) ([]*Token, error) {
	var tokens []*Token
	var err error
	err = DB.Where("user_id = ?", userId).Order("id desc").Limit(num).Offset(startIdx).Find(&tokens).Error
	return tokens, err
}

// sanitizeLikePattern 校验并清洗用户输入的 LIKE 搜索模式。
// 规则：
//  1. 转义 ! 和 _（使用 ! 作为 ESCAPE 字符，兼容 MySQL/PostgreSQL/SQLite）
//  2. 连续的 % 合并为单个 %
//  3. 最多允许 2 个 %
//  4. 含 % 时（模糊搜索），去掉 % 后关键词长度必须 >= 2
//  5. 不含 % 时按精确匹配
func sanitizeLikePattern(input string) (string, error) {
	// 1. 先转义 ESCAPE 字符 ! 自身，再转义 _
	//    使用 ! 而非 \ 作为 ESCAPE 字符，避免 MySQL 中反斜杠的字符串转义问题
	input = strings.ReplaceAll(input, "!", "!!")
	input = strings.ReplaceAll(input, `_`, `!_`)

	if err := validateLikePattern(input); err != nil {
		return "", err
	}

	// 5. 无 % 时，精确全匹配
	return input, nil
}

func validateLikePattern(input string) error {
	// 1. 连续的 % 直接拒绝
	if strings.Contains(input, "%%") {
		return common.NewMessage("The search pattern cannot contain consecutive % wildcards")
	}

	// 2. 统计 % 数量，不得超过 2
	count := strings.Count(input, "%")
	if count > 2 {
		return common.NewMessage("The search pattern can contain at most 2 % wildcards")
	}

	// 3. 含 % 时，去掉 % 后关键词长度必须 >= 2
	if count > 0 {
		stripped := strings.ReplaceAll(input, "%", "")
		if len(stripped) < 2 {
			return common.NewMessage("Fuzzy search keywords must be at least 2 characters long")
		}
	}

	return nil
}

const searchHardLimit = 100

func SearchUserTokens(userId int, keyword string, token string, offset int, limit int) (tokens []*Token, total int64, err error) {
	// model 层强制截断
	if limit <= 0 || limit > searchHardLimit {
		limit = searchHardLimit
	}
	if offset < 0 {
		offset = 0
	}

	if token != "" {
		token = strings.TrimPrefix(token, "sk-")
	}

	// 超量用户（令牌数超过上限）只允许精确搜索，禁止模糊搜索
	maxTokens := operation_setting.GetMaxUserTokens()
	hasFuzzy := strings.Contains(keyword, "%") || strings.Contains(token, "%")
	if hasFuzzy {
		count, err := CountUserTokens(userId)
		if err != nil {
			common.SysLog(common.LogText("failed to count user tokens: %s", err.Error()))
			return nil, 0, common.NewMessage("Failed to get the token count")
		}
		if int(count) > maxTokens {
			return nil, 0, common.NewMessage("Token count exceeds the limit. Only exact search is allowed, do not use the % wildcard")
		}
	}

	baseQuery := DB.Model(&Token{}).Where("user_id = ?", userId)

	// 非空才加 LIKE 条件，空则跳过（不过滤该字段）
	if keyword != "" {
		keywordPattern, err := sanitizeLikePattern(keyword)
		if err != nil {
			return nil, 0, err
		}
		baseQuery = baseQuery.Where("name LIKE ? ESCAPE '!'", keywordPattern)
	}
	if token != "" {
		tokenPattern, err := sanitizeLikePattern(token)
		if err != nil {
			return nil, 0, err
		}
		baseQuery = baseQuery.Where(commonKeyCol+" LIKE ? ESCAPE '!'", tokenPattern)
	}

	// 先查匹配总数（用于分页，受 maxTokens 上限保护，避免全表 COUNT）
	err = baseQuery.Limit(maxTokens).Count(&total).Error
	if err != nil {
		common.SysError(common.LogText("failed to count search tokens: %s", err.Error()))
		return nil, 0, common.NewMessage("Failed to search tokens")
	}

	// 再分页查数据
	err = baseQuery.Order("id desc").Offset(offset).Limit(limit).Find(&tokens).Error
	if err != nil {
		common.SysError(common.LogText("failed to search tokens: %s", err.Error()))
		return nil, 0, common.NewMessage("Failed to search tokens")
	}
	return tokens, total, nil
}

func ValidateUserToken(key string) (token *Token, err error) {
	if key == "" {
		return nil, ErrTokenNotProvided
	}
	token, err = GetTokenByKey(key, false)
	if err == nil {
		// Disabled keys never participate in automatic recovery.
		if token.Status == common.TokenStatusDisabled {
			if token.MonitorTriggeredRule == TokenMonitorRuleCacheHit || token.MonitorTriggeredRule == TokenMonitorRuleBoth {
				return token, ErrTokenMonitorDisabled
			}
			return token, ErrTokenInvalid
		}

		// 自愈：历史上（以及旧版本在无 Redis 时）会把「额度耗尽」「已过期」
		// 永久写进 status。用户后来充值了、把过期时间改长了，令牌却永远卡
		// 在 Exhausted/Expired，客户端只会看到「API 密钥无效」—— 这就是用户
		// 反馈的「用着用着突然令牌失效」。
		//
		// 这里在**条件已经不成立**时把状态拉回 Enabled：额度够、没过期、
		// 账号正常，令牌就该能用。
		if token.Status == common.TokenStatusExhausted || token.Status == common.TokenStatusExpired {
			expired := token.ExpiredTime != -1 && token.ExpiredTime < common.GetTimestamp()
			exhausted := !token.UnlimitedQuota && token.RemainQuota <= 0
			if !expired && !exhausted {
				token.Status = common.TokenStatusEnabled
				if err := token.SelectUpdate(); err != nil {
					common.SysLog("failed to restore token status: " + err.Error())
				}
			} else {
				return token, ErrTokenInvalid
			}
		}

		// 过期判定。
		//
		// 关键：**过期状态不再永久写库**。
		// 原实现在无 Redis 时把 status 写成 Expired 并落库，于是用户后来把
		// 过期时间改长（甚至充值续期）也救不回来 —— 令牌永远卡在 Expired，
		// 客户端只会看到「API 密钥无效」。现在改成纯运行时判定：过期时间
		// 往后调整后，令牌立刻自动恢复可用。
		if token.ExpiredTime != -1 && token.ExpiredTime < common.GetTimestamp() {
			return token, ErrTokenInvalid
		}

		// 额度耗尽判定。
		//
		// 同样**不再写库**：额度是账户余额的镜像，用户充值后令牌应当立刻
		// 恢复可用，而不是永远卡在 Exhausted。
		//
		// 无限额度令牌根本不受额度约束，不走这条判定 —— 原实现虽然也检查了
		// UnlimitedQuota，但历史上仍有无限令牌被写成 Exhausted（历史数据），
		// 这里保持显式保护。
		if !token.UnlimitedQuota && token.RemainQuota <= 0 {
			return token, ErrTokenInvalid
		}
		return token, nil
	}
	common.SysLog(common.LogText("ValidateUserToken: failed to get token: %s", err.Error()))
	if errors.Is(err, gorm.ErrRecordNotFound) {
		return nil, ErrTokenInvalid
	}
	return nil, fmt.Errorf("%w: %v", ErrDatabase, err)
}

func GetTokenByIds(id int, userId int) (*Token, error) {
	if id == 0 || userId == 0 {
		return nil, common.NewMessage("Token ID or user ID is empty")
	}
	token := Token{Id: id, UserId: userId}
	var err error = nil
	err = DB.First(&token, "id = ? and user_id = ?", id, userId).Error
	return &token, err
}

func GetTokenById(id int) (*Token, error) {
	if id == 0 {
		return nil, errors.New("token id is empty")
	}
	token := Token{Id: id}
	var err error = nil
	err = DB.First(&token, "id = ?", id).Error
	return &token, err
}

func GetTokenByKey(key string, fromDB bool) (token *Token, err error) {
	if !fromDB && common.RedisEnabled {
		// Try Redis first
		token, err := cacheGetTokenByKey(key)
		if err == nil {
			return token, nil
		}
		// Don't return error - fall through to DB
	}
	token = &Token{}
	if err = DB.Where(commonKeyCol+" = ?", key).First(token).Error; err != nil {
		return nil, err
	}
	// Some database collations compare keys case-insensitively. Require
	// the exact credential before authorizing or caching its metadata.
	if subtle.ConstantTimeCompare([]byte(key), []byte(token.Key)) != 1 {
		return nil, gorm.ErrRecordNotFound
	}
	if common.RedisEnabled {
		// 用数据库快照初始化或修复元数据，Lua 保留正在使用的额度计数。
		// 初始化失败不影响本次读取。
		if _, cacheErr := cacheInitToken(*token); cacheErr != nil {
			common.SysLog(common.LogText("failed to init token cache: %s", cacheErr.Error()))
		}
	}
	return token, nil
}

func (token *Token) Insert() error {
	var err error
	err = DB.Create(token).Error
	return err
}

func (token *Token) invalidateCacheBeforeMutation(action string) {
	// 写库前失效缓存并设置 fence，防止并发读者把过期快照重新写回缓存。
	if cacheErr := invalidateTokenCacheForMutation(token.Key); cacheErr != nil {
		common.SysLog(common.LogText("failed to invalidate token cache before %s: %s", action, cacheErr.Error()))
	}
}

func (token *Token) updateSettings(db *gorm.DB, monitorChanged bool) error {
	fields := []string{"name", "expired_time", "remain_quota", "unlimited_quota", "model_limits_enabled",
		"model_limits", "allow_ips", "group", "cross_group_retry", "auto_groups", "allow_user_quota_query", "protocol_conversion"}
	if monitorChanged {
		fields = append(fields, "monitor_config", "monitor_started_at")
	}
	return db.Model(token).Select(fields).Updates(token).Error
}

// Update saves key settings without writing stale status or monitor state.
func (token *Token) Update() error {
	token.invalidateCacheBeforeMutation("update")
	return token.updateSettings(DB, false)
}

// UpdateWithMonitorReset applies edited rules and restarts sampling without
// re-enabling a stopped key or deleting its recorded reason for stopping.
func (token *Token) UpdateWithMonitorReset() error {
	token.invalidateCacheBeforeMutation("update monitor settings")
	return DB.Transaction(func(tx *gorm.DB) error {
		if err := token.updateSettings(tx, true); err != nil {
			return err
		}
		return ResetTokenMonitorStateTx(tx, token.Id)
	})
}

// UpdateStatus changes only status and, on re-enable, clears the monitor's
// trigger and samples using the current locked row rather than a form snapshot.
func (token *Token) UpdateStatus(status int) (int, error) {
	if status != common.TokenStatusEnabled && status != common.TokenStatusDisabled {
		return 0, common.NewMessage("Invalid request")
	}
	var current Token
	var previous int
	err := DB.Transaction(func(tx *gorm.DB) error {
		if err := lockForUpdate(tx).First(&current, "id = ? AND user_id = ?", token.Id, token.UserId).Error; err != nil {
			return err
		}
		previous = current.Status
		if status == common.TokenStatusEnabled {
			if previous == common.TokenStatusExpired && current.ExpiredTime != -1 && current.ExpiredTime <= common.GetTimestamp() {
				return common.NewMessage("Token has expired and cannot be enabled. Please modify the expiration time or set it to never expire")
			}
			if previous == common.TokenStatusExhausted && !current.UnlimitedQuota && current.RemainQuota <= 0 {
				return common.NewMessage("Token quota is exhausted and cannot be enabled. Please modify the remaining quota or set it to unlimited")
			}
		}
		if status == previous {
			return nil
		}
		current.invalidateCacheBeforeMutation("status update")
		current.Status = status
		if status == common.TokenStatusDisabled {
			return tx.Model(&current).Update("status", status).Error
		}
		current.MonitorTriggeredRule = ""
		current.MonitorTriggeredAt = 0
		if err := tx.Model(&current).Select("status", "monitor_triggered_rule", "monitor_triggered_at").Updates(&current).Error; err != nil {
			return err
		}
		return ResetTokenMonitorStateTx(tx, current.Id)
	})
	if err == nil {
		*token = current
	}
	return previous, err
}

func (token *Token) SelectUpdate() (err error) {
	token.invalidateCacheBeforeMutation("status update")
	// This can update zero values
	return DB.Model(token).Select("accessed_time", "status").Updates(token).Error
}

func (token *Token) Delete() (err error) {
	token.invalidateCacheBeforeMutation("delete")
	return DB.Transaction(func(tx *gorm.DB) error {
		if err = tx.Delete(token).Error; err != nil {
			return err
		}
		return ResetTokenMonitorStateTx(tx, token.Id)
	})
}

func (token *Token) IsModelLimitsEnabled() bool {
	return token.ModelLimitsEnabled
}

func (token *Token) GetModelLimits() []string {
	if token.ModelLimits == "" {
		return []string{}
	}
	return strings.Split(token.ModelLimits, ",")
}

func (token *Token) GetModelLimitsMap() map[string]bool {
	limits := token.GetModelLimits()
	limitsMap := make(map[string]bool)
	for _, limit := range limits {
		limitsMap[limit] = true
	}
	return limitsMap
}

func DisableModelLimits(tokenId int) error {
	token, err := GetTokenById(tokenId)
	if err != nil {
		return err
	}
	token.ModelLimitsEnabled = false
	token.ModelLimits = ""
	return token.Update()
}

func DeleteTokenById(id int, userId int) (err error) {
	// Why we need userId here? In case user want to delete other's token.
	if id == 0 || userId == 0 {
		return common.NewMessage("Token ID or user ID is empty")
	}
	token := Token{Id: id, UserId: userId}
	err = DB.Where(token).First(&token).Error
	if err != nil {
		return err
	}
	return token.Delete()
}

func IncreaseTokenQuota(tokenId int, key string, quota int) (err error) {
	if quota < 0 {
		return errors.New("quota cannot be negative")
	}
	if common.RedisEnabled {
		gopool.Go(func() {
			// 守卫式增量：哈希不存在时跳过，由下次读取从数据库水合，
			// 绝不创建只有配额字段的残缺哈希。
			if _, err := cacheApplyTokenQuotaDelta(tokenId, key, int64(quota)); err != nil {
				common.SysLog(common.LogText("failed to increase token quota: %s", err.Error()))
			}
		})
	}
	if common.BatchUpdateEnabled {
		addNewRecord(BatchUpdateTypeTokenQuota, tokenId, quota)
		return nil
	}
	return increaseTokenQuota(tokenId, quota)
}

func increaseTokenQuota(id int, quota int) (err error) {
	err = DB.Model(&Token{}).Where("id = ?", id).Updates(
		map[string]any{
			"remain_quota":  gorm.Expr("remain_quota + ?", quota),
			"used_quota":    gorm.Expr("used_quota - ?", quota),
			"accessed_time": common.GetTimestamp(),
		},
	).Error
	return err
}

func DecreaseTokenQuota(id int, key string, quota int) (err error) {
	if quota < 0 {
		return errors.New("quota cannot be negative")
	}
	if common.RedisEnabled {
		gopool.Go(func() {
			if _, err := cacheApplyTokenQuotaDelta(id, key, int64(-quota)); err != nil {
				common.SysLog(common.LogText("failed to decrease token quota: %s", err.Error()))
			}
		})
	}
	if common.BatchUpdateEnabled {
		addNewRecord(BatchUpdateTypeTokenQuota, id, -quota)
		return nil
	}
	return decreaseTokenQuota(id, quota)
}

func decreaseTokenQuota(id int, quota int) (err error) {
	err = DB.Model(&Token{}).Where("id = ?", id).Updates(
		map[string]any{
			"remain_quota":  gorm.Expr("remain_quota - ?", quota),
			"used_quota":    gorm.Expr("used_quota + ?", quota),
			"accessed_time": common.GetTimestamp(),
		},
	).Error
	return err
}

// CountUserTokens returns total number of tokens for the given user, used for pagination
func CountUserTokens(userId int) (int64, error) {
	var total int64
	err := DB.Model(&Token{}).Where("user_id = ?", userId).Count(&total).Error
	return total, err
}

// BatchDeleteTokens 删除指定用户的一组令牌，返回成功删除数量
func BatchDeleteTokens(ids []int, userId int) (int, error) {
	if len(ids) == 0 {
		return 0, common.NewMessage("Token IDs cannot be empty")
	}

	tx := DB.Begin()

	var tokens []Token
	if err := tx.Where("user_id = ? AND id IN (?)", userId, ids).Find(&tokens).Error; err != nil {
		tx.Rollback()
		return 0, err
	}
	if err := invalidateTokensCache(tokens); err != nil {
		common.SysLog(common.LogText("failed to invalidate token cache before batch delete: %s", err.Error()))
	}

	if err := tx.Where("user_id = ? AND id IN (?)", userId, ids).Delete(&Token{}).Error; err != nil {
		tx.Rollback()
		return 0, err
	}

	if err := tx.Commit().Error; err != nil {
		return 0, err
	}

	return len(tokens), nil
}

func GetTokenKeysByIds(ids []int, userId int) ([]Token, error) {
	var tokens []Token
	err := DB.Select("id", commonKeyCol).
		Where("user_id = ? AND id IN (?)", userId, ids).
		Find(&tokens).Error
	return tokens, err
}

// InvalidateUserTokensCache 清理指定用户所有令牌在 Redis 中的缓存，
// 配合 InvalidateUserCache 使用，可在用户被禁用/删除时立即阻断其令牌的请求。
// 下一次请求将从数据库重新加载令牌及用户状态，从而立即识别出被禁用的用户。
func InvalidateUserTokensCache(userId int) error {
	if !common.RedisEnabled {
		return nil
	}
	if userId <= 0 {
		return errors.New("invalid user id")
	}
	var tokens []Token
	if err := DB.Unscoped().
		Select("id", commonKeyCol).
		Where("user_id = ?", userId).
		Find(&tokens).Error; err != nil {
		return err
	}
	return invalidateTokensCache(tokens)
}

func invalidateTokensCache(tokens []Token) error {
	if !common.RedisEnabled {
		return nil
	}
	var firstErr error
	for _, t := range tokens {
		if t.Key == "" {
			continue
		}
		if err := invalidateTokenCacheForMutation(t.Key); err != nil && firstErr == nil {
			firstErr = err
		}
	}
	return firstErr
}

// RecoverOrphanedTokenStates 修复「账号正常、但令牌状态被历史逻辑写死」的
// 失效令牌。
//
// 背景：旧版本在没有 Redis 时，会把「额度耗尽」「已过期」**永久**写进
// tokens.status。用户后来充值了、把过期时间改长了，令牌却永远卡在
// Exhausted / Expired，客户端只会看到「API 密钥无效」—— 用户反馈的
// 「用着用着令牌突然失效」。
//
// 这里在启动时做一次兜底修复：只处理**条件已经不成立**的令牌
// （额度够、没过期、账号正常），把它们的状态拉回 Enabled。
//
// 刻意**不动** status = Disabled 的令牌 —— 那是管理员/用户明确表达的
// 意图，自动恢复会推翻人的决定。
//
// 返回修复的条数。
func RecoverOrphanedTokenStates() (int64, error) {
	now := common.GetTimestamp()

	// 找出所有「非 Disabled 的异常状态」令牌：Exhausted(4) / Expired(3)。
	var candidates []Token
	if err := DB.Where("status IN ?", []int{common.TokenStatusExhausted, common.TokenStatusExpired}).
		Find(&candidates).Error; err != nil {
		return 0, err
	}
	if len(candidates) == 0 {
		return 0, nil
	}

	// 一次性取出这些令牌所属账号的状态，避免逐条查询。
	userIds := make([]int, 0, len(candidates))
	for _, t := range candidates {
		userIds = append(userIds, t.UserId)
	}
	var users []User
	if err := DB.Unscoped().Select("id", "status").Where("id IN ?", userIds).Find(&users).Error; err != nil {
		return 0, err
	}
	enabledUsers := make(map[int]bool, len(users))
	for _, u := range users {
		enabledUsers[u.Id] = u.Status == common.UserStatusEnabled
	}

	recoverable := make([]int, 0, len(candidates))
	for _, t := range candidates {
		if !enabledUsers[t.UserId] {
			// 账号本身被封：令牌失效是**正确**的，不动。
			continue
		}
		expired := t.ExpiredTime != -1 && t.ExpiredTime < now
		exhausted := !t.UnlimitedQuota && t.RemainQuota <= 0
		if expired || exhausted {
			// 条件仍然成立：令牌确实该失效，不动。
			continue
		}
		recoverable = append(recoverable, t.Id)
	}
	if len(recoverable) == 0 {
		return 0, nil
	}

	result := DB.Model(&Token{}).Where("id IN ?", recoverable).Update("status", common.TokenStatusEnabled)
	if result.Error != nil {
		return 0, result.Error
	}
	if result.RowsAffected > 0 {
		common.SysLog(fmt.Sprintf("recovered %d orphaned token statuses (users were enabled but tokens stayed disabled by old quota/expiry logic)", result.RowsAffected))
	}
	return result.RowsAffected, nil
}
