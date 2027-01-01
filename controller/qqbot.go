package controller

import (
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

// GetQQBindStatus 返回当前用户是否已绑定 QQ。
func GetQQBindStatus(c *gin.Context) {
	userId := c.GetInt("id")
	u, err := model.GetUserById(userId, true)
	if err != nil {
		common.ApiError(c, err)
		return
	}
	bound := u.QQId != ""
	masked := ""
	if bound && len(u.QQId) >= 4 {
		masked = "****" + u.QQId[len(u.QQId)-4:]
	}
	common.ApiSuccess(c, gin.H{
		"bound":   bound,
		"qq_mask": masked,
	})
}

// CreateQQBindCode 生成一次性绑定码，用户在机器人里发指令核销。
func CreateQQBindCode(c *gin.Context) {
	userId := c.GetInt("id")
	if !operation_setting.GetCheckinSetting().Enabled {
		// 绑定与签到解耦，这里不强制签到开关，但机器人代签到需要签到开启；不在此阻塞。
	}
	u, err := model.GetUserById(userId, true)
	if err != nil {
		common.ApiError(c, err)
		return
	}
	if u.QQId != "" {
		common.ApiErrorMsg(c, "该账号已绑定 QQ，请先在机器人里解绑")
		return
	}
	code, expiresAt, err := model.IssueQQBindCode(userId)
	if err != nil {
		common.ApiError(c, err)
		return
	}
	common.ApiSuccess(c, gin.H{
		"code":       code,
		"expires_at": expiresAt,
		"command":    "/绑定 " + code,
	})
}

// ---------------------------------------------------------------- 机器人端（X-Bot-Token）

// quotaToClover 把底层 quota 换算成用户看到的真实额度（1 🍀 = 500,000 quota）。
func quotaToClover(quota int64) float64 {
	return float64(quota) / common.QuotaPerUnit
}

func qqBotGuard(c *gin.Context) bool {
	if !model.QQBotEnabled() {
		c.JSON(http.StatusServiceUnavailable, gin.H{"success": false, "message": "机器人接口未启用"})
		return false
	}
	token := c.GetHeader("X-Bot-Token")
	if token == "" || token != model.QQBotToken() {
		c.JSON(http.StatusForbidden, gin.H{"success": false, "message": "内部密钥不对"})
		return false
	}
	return true
}

// QQBotBind 机器人核销绑定码：{code, subject}。
func QQBotBind(c *gin.Context) {
	if !qqBotGuard(c) {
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
	userId, err := model.ConsumeQQBindCode(req.Code, req.Subject)
	if err != nil {
		msg := err.Error()
		switch {
		case errors.Is(err, model.ErrBindCodeInvalid):
			msg = "绑定码无效"
		case errors.Is(err, model.ErrBindCodeUsed):
			msg = "绑定码已使用"
		case errors.Is(err, model.ErrBindCodeExpired):
			msg = "绑定码已过期"
		case errors.Is(err, model.ErrIdentityAlreadyBound):
			msg = "该 QQ 已绑定其他账号，请先解绑"
		case errors.Is(err, model.ErrIdentityAccountDifferent):
			msg = "该账号已绑定其他 QQ，请先解绑"
		}
		common.ApiErrorMsg(c, msg)
		return
	}
	model.RecordLog(userId, model.LogTypeSystem, common.NewMessage("QQ 机器人完成账号绑定"))
	common.ApiSuccess(c, gin.H{"user_id": userId})
}

// QQBotUnbind 机器人解绑：{subject} 或 {user_id}。
func QQBotUnbind(c *gin.Context) {
	if !qqBotGuard(c) {
		return
	}
	var req struct {
		Subject string `json:"subject"`
		UserId  int    `json:"user_id"`
	}
	_ = common.DecodeJson(c.Request.Body, &req)
	if err := model.ClearQQBind(req.UserId, req.Subject); err != nil {
		common.ApiError(c, err)
		return
	}
	common.ApiSuccess(c, gin.H{"ok": true})
}

// QQBotLookup 机器人按 QQ 号查绑定：?subject=。
func QQBotLookup(c *gin.Context) {
	if !qqBotGuard(c) {
		return
	}
	subject := c.Query("subject")
	u, err := model.GetUserByQQId(subject)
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

// QQBotCheckin 机器人替绑定的 QQ 签到：{subject} 或 {user_id}。
func QQBotCheckin(c *gin.Context) {
	if !qqBotGuard(c) {
		return
	}
	if !operation_setting.IsCheckinEnabled() {
		common.ApiSuccess(c, gin.H{"success": false, "reason": "checkin_disabled", "message": "签到功能未启用"})
		return
	}
	if !operation_setting.IsCheckinQQBotEnabled() {
		common.ApiSuccess(c, gin.H{"success": false, "reason": "channel_disabled", "message": "QQ 机器人签到未启用"})
		return
	}
	var req struct {
		Subject string `json:"subject"`
		UserId  int    `json:"user_id"`
	}
	_ = common.DecodeJson(c.Request.Body, &req)

	userId := req.UserId
	if userId <= 0 {
		u, err := model.GetUserByQQId(req.Subject)
		if err != nil {
			common.ApiSuccess(c, gin.H{"success": false, "reason": "not_bound", "message": "该 QQ 尚未绑定账号"})
			return
		}
		userId = u.Id
	} else {
		// 校验账号存在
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
	model.RecordLog(userId, model.LogTypeSystem, common.NewMessage("QQ 机器人代签到，获得额度 "+strconv.FormatFloat(quotaToClover(int64(ck.QuotaAwarded)), 'f', -1, 64)+" 🍀"))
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

// QQBotCheckinStatus returns monthly check-in history and active reward expiry data.
func QQBotCheckinStatus(c *gin.Context) {
	if !qqBotGuard(c) {
		return
	}
	if !operation_setting.GetCheckinSetting().Enabled {
		common.ApiSuccess(c, gin.H{"success": false, "reason": "checkin_disabled", "message": "签到功能未启用"})
		return
	}
	subject := strings.TrimSpace(c.Query("subject"))
	user, err := model.GetUserByQQId(subject)
	if subject == "" || err != nil {
		common.ApiSuccess(c, gin.H{"success": false, "reason": "not_bound", "message": "该 QQ 尚未绑定账号"})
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
	if len(grants) == 0 {
		limitedTotal, earliestExpiresAt = 0, 0
	} else {
		limitedTotal, earliestExpiresAt = 0, 0
		for _, grant := range grants {
			limitedTotal += grant.Remaining
			if earliestExpiresAt == 0 || grant.ExpiresAt < earliestExpiresAt {
				earliestExpiresAt = grant.ExpiresAt
			}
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

// ---------------------------------------------------------------- 管理员（UserRead/UserWrite）

// QQAdminList 管理员分页查看绑定情况：?keyword=（匹配用户名/邮箱/QQ）。
func QQAdminList(c *gin.Context) {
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
		q = q.Where("COALESCE(TRIM(qq_id), '') <> ''")
	} else {
		q = q.Where("COALESCE(TRIM(qq_id), '') = ''")
	}
	if keyword != "" {
		like := "%" + keyword + "%"
		q = q.Where("(username LIKE ? OR email LIKE ? OR qq_id LIKE ?)", like, like, like)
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
			"id":       u.Id,
			"username": u.Username,
			"email":    u.Email,
			"qq_id":    u.QQId,
			"group":    u.Group,
			"status":   u.Status,
		})
	}
	today := time.Now().Format("2006-01-02")
	var boundTotal, todayChecked int64
	model.DB.Model(&model.User{}).Where("COALESCE(TRIM(qq_id), '') <> ''").Count(&boundTotal)
	model.DB.Model(&model.User{}).Joins("JOIN checkins ON checkins.user_id = users.id").Where("COALESCE(TRIM(users.qq_id), '') <> '' AND checkins.checkin_date = ?", today).Distinct("users.id").Count(&todayChecked)
	rate := float64(0)
	if boundTotal > 0 {
		rate = float64(todayChecked) * 100 / float64(boundTotal)
	}
	common.ApiSuccess(c, gin.H{
		"items": items, "total": total, "page": page, "page_size": size,
		"stats": gin.H{"bound_total": boundTotal, "today_checked_in": todayChecked, "today_checkin_rate": rate},
	})
}

// QQAdminSet 管理员为某用户设置/修改绑定 QQ：{user_id, qq_id}。
func QQAdminSet(c *gin.Context) {
	var req struct {
		UserId int    `json:"user_id"`
		QQId   string `json:"qq_id"`
	}
	if err := common.DecodeJson(c.Request.Body, &req); err != nil || req.UserId <= 0 {
		common.ApiErrorMsg(c, "参数无效")
		return
	}
	req.QQId = strings.TrimSpace(req.QQId)
	if _, err := model.GetUserById(req.UserId, false); err != nil {
		common.ApiErrorMsg(c, "用户不存在")
		return
	}
	// 一个 QQ 只能绑一个账号：先清掉其它账号上的同一 QQ
	if req.QQId != "" {
		model.DB.Model(&model.User{}).Where("qq_id = ? AND id <> ?", req.QQId, req.UserId).Update("qq_id", "")
	}
	if err := model.DB.Model(&model.User{}).Where("id = ?", req.UserId).Update("qq_id", req.QQId).Error; err != nil {
		common.ApiError(c, err)
		return
	}
	model.RecordLog(req.UserId, model.LogTypeSystem, common.NewMessage("管理员修改 QQ 绑定为 "+req.QQId))
	common.ApiSuccess(c, gin.H{"ok": true})
}

// QQAdminClear 管理员解绑某用户 QQ：{user_id}。
func QQAdminClear(c *gin.Context) {
	var req struct {
		UserId int `json:"user_id"`
	}
	_ = common.DecodeJson(c.Request.Body, &req)
	if req.UserId <= 0 {
		common.ApiErrorMsg(c, "参数无效")
		return
	}
	if err := model.ClearQQBind(req.UserId, ""); err != nil {
		common.ApiError(c, err)
		return
	}
	model.RecordLog(req.UserId, model.LogTypeSystem, common.NewMessage("管理员解除了 QQ 绑定"))
	common.ApiSuccess(c, gin.H{"ok": true})
}
