package controller

import (
	"net/http"
	"time"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/model"

	"github.com/gin-gonic/gin"
)

// 兼容层：保持旧机器人调用的 /bind/api/bot/* 契约不变（X-Bind-Token、旧字段），
// 但内部改为读写 New API 自己的 users.qq_id，不再依赖外部 qqbind 服务。
// 旧机器人的 base_url 仍是 https://站点/bind，nginx 把 /bind/api/bot/* 指到本服务。

func qqCompatGuard(c *gin.Context) bool {
	token := c.GetHeader("X-Bind-Token")
	expect := model.QQBotToken()
	if expect == "" || token != expect {
		c.JSON(http.StatusForbidden, gin.H{"detail": "内部密钥不对"})
		return false
	}
	return true
}

func qqCompatWhy(err string) string {
	switch err {
	case "invalid":
		return "notfound"
	case "used":
		return "used"
	case "expired":
		return "expired"
	default:
		return ""
	}
}

// QQBotCompatBind 旧契约：POST /bind/api/bot/bind {code,subject,kind,name,group}
// 返回 {ok, why, username, user_id, previous_account, rebind}。
func QQBotCompatBind(c *gin.Context) {
	if !qqCompatGuard(c) {
		return
	}
	var req struct {
		Code    string `json:"code"`
		Subject string `json:"subject"`
		Kind    string `json:"kind"`
		Name    string `json:"name"`
		Group   string `json:"group"`
	}
	if err := common.DecodeJson(c.Request.Body, &req); err != nil {
		c.JSON(http.StatusOK, gin.H{"ok": false, "why": "notfound"})
		return
	}
	if req.Code == "" || req.Subject == "" {
		c.JSON(http.StatusOK, gin.H{"ok": false, "why": "notfound"})
		return
	}

	// 记录旧的绑定（用于返回 previous_account / rebind）
	prevUsername := ""
	if prevUser, err := model.GetUserByQQId(req.Subject); err == nil {
		prevUsername = prevUser.Username
	}

	userId, err := consumeQQBindCompat(req.Code, req.Subject)
	if err != nil {
		c.JSON(http.StatusOK, gin.H{"ok": false, "why": qqCompatWhy(err.Error())})
		return
	}

	u, _ := model.GetUserById(userId, true)
	username := ""
	if u != nil {
		username = u.Username
	}
	model.RecordLog(userId, model.LogTypeSystem, common.NewMessage("QQ 机器人完成账号绑定"))
	resp := gin.H{
		"ok":       true,
		"username": username,
		"user_id":  userId,
		"rebind":   prevUsername != "",
	}
	if prevUsername != "" {
		resp["previous_account"] = prevUsername
	}
	c.JSON(http.StatusOK, resp)
}

// consumeQQBindCompat 把 model.ConsumeQQBindCode 的错误翻译成稳定 reason。
func consumeQQBindCompat(code, subject string) (int, error) {
	return model.ConsumeQQBindCodeReason(code, subject)
}

// QQBotCompatUnbind 旧契约：POST /bind/api/bot/unbind {subject}，返回 {ok, username}。
func QQBotCompatUnbind(c *gin.Context) {
	if !qqCompatGuard(c) {
		return
	}
	var req struct {
		Subject string `json:"subject"`
	}
	_ = common.DecodeJson(c.Request.Body, &req)
	username := ""
	if u, err := model.GetUserByQQId(req.Subject); err == nil {
		username = u.Username
	}
	if err := model.ClearQQBind(0, req.Subject); err != nil {
		c.JSON(http.StatusOK, gin.H{"ok": false})
		return
	}
	c.JSON(http.StatusOK, gin.H{"ok": true, "username": username})
}

// QQBotCompatStats 旧契约：GET /bind/api/bot/stats，返回 {total,today,waiting,recent}。
// 旧机器人据此做看板；这里用 users.qq_id 与绑定码表补齐，绝不回 HTML 页面。
func QQBotCompatStats(c *gin.Context) {
	if !qqCompatGuard(c) {
		return
	}
	now := time.Now().Unix()
	var total, today, waiting int64
	model.DB.Model(&model.User{}).Where("COALESCE(TRIM(qq_id), '') <> ''").Count(&total)
	model.DB.Model(&model.IdentityBindCode{}).Where("provider = ? AND used_at > ?", model.IdentityProviderQQ, now-86400).Count(&today)
	model.DB.Model(&model.IdentityBindCode{}).Where("provider = ? AND used_at = 0 AND expires_at > ?", model.IdentityProviderQQ, now).Count(&waiting)
	c.JSON(http.StatusOK, gin.H{
		"total":   total,
		"today":   today,
		"waiting": waiting,
		"recent":  []any{},
	})
}

// QQBotCompatLookup 旧契约：GET /bind/api/bot/lookup?subject=，
// 返回 {ok, username, user_id, bound_at_text}。
func QQBotCompatLookup(c *gin.Context) {
	if !qqCompatGuard(c) {
		return
	}
	subject := c.Query("subject")
	u, err := model.GetUserByQQId(subject)
	if err != nil {
		c.JSON(http.StatusOK, gin.H{"ok": false})
		return
	}
	c.JSON(http.StatusOK, gin.H{
		"ok":       true,
		"username": u.Username,
		"user_id":  u.Id,
	})
}
