package controller

// access_v2_tokens.go —— 「令牌名刷」Tab 上的按名检索 + 吊销接口。
//
// 背景：令牌名刷 Tab 原来只能看聚类模式（pattern / 数量 / 用户数），
// 看到可疑 pattern 却没法定位到具体令牌、更没法吊销，处置要绕到别处。
//
// 这里补两个端点：
//   GET  /api/account-access/tokens?keyword=&limit=   按令牌名 / 用户名 / 显示名 / 用户ID / 令牌ID 检索
//   POST /api/account-access/tokens/:id/revoke        吊销单条令牌
//
// 吊销语义 = 把 tokens.status 置为 2（Disabled）：该令牌立即失去调用能力，
// 但数据保留、可再启用恢复。动作落 account_access_audit，带操作者与来源。

import (
	"encoding/json"
	"fmt"
	"net/http"
	"strconv"
	"strings"
	"time"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/model"
	"github.com/QuantumNous/new-api/service/authz"
	"github.com/gin-gonic/gin"
)

// accessV2TokenRow 是检索结果的一行。不返回 key 本体，避免凭据外泄。
type accessV2TokenRow struct {
	ID             int    `gorm:"column:id" json:"id"`
	UserID         int    `gorm:"column:user_id" json:"user_id"`
	Username       string `gorm:"column:username" json:"username"`
	DisplayName    string `gorm:"column:display_name" json:"display_name"`
	Name           string `gorm:"column:name" json:"name"`
	Status         int    `gorm:"column:status" json:"status"`
	RemainQuota    int    `gorm:"column:remain_quota" json:"remain_quota"`
	UnlimitedQuota bool   `gorm:"column:unlimited_quota" json:"unlimited_quota"`
	UsedQuota      int    `gorm:"column:used_quota" json:"used_quota"`
	CreatedTime    int64  `gorm:"column:created_time" json:"created_time"`
	AccessedTime   int64  `gorm:"column:accessed_time" json:"accessed_time"`
}

// ListAccessV2Tokens GET /api/account-access/tokens
//
// keyword 为空时回最近 limit 条，方便直接看现状；非空时按名称/用户模糊匹配，
// 或按纯数字精确匹配令牌 ID / 用户 ID。
func ListAccessV2Tokens(c *gin.Context) {
	limit, _ := strconv.Atoi(c.DefaultQuery("limit", "50"))
	if limit < 1 || limit > 200 {
		limit = 50
	}
	keyword := strings.TrimSpace(c.Query("keyword"))

	q := model.DB.Table("tokens AS t").
		Select("t.id, t.user_id, u.username, u.display_name, t.name, t.status, " +
			"t.remain_quota, t.unlimited_quota, t.used_quota, t.created_time, t.accessed_time").
		Joins("LEFT JOIN users u ON u.id = t.user_id").
		Where("t.deleted_at IS NULL")

	if keyword != "" {
		like := "%" + keyword + "%"
		q = q.Where(
			"(t.name ILIKE ? OR u.username ILIKE ? OR u.display_name ILIKE ? "+
				"OR CAST(t.id AS TEXT) = ? OR CAST(t.user_id AS TEXT) = ?)",
			like, like, like, keyword, keyword,
		)
	}

	rows := []accessV2TokenRow{}
	if err := q.Order("t.id DESC").Limit(limit).Scan(&rows).Error; err != nil {
		common.SysError("access_v2: list tokens failed: " + err.Error())
		c.JSON(http.StatusInternalServerError, gin.H{"success": false, "message": "query failed"})
		return
	}
	c.JSON(http.StatusOK, gin.H{"success": true, "data": rows})
}

// RevokeAccessV2Token POST /api/account-access/tokens/:id/revoke
//
// 路由层已要求 risk.write，这里再按「停用令牌 ≈ 剥夺使用权」判一次 risk_ban，
// 与封号走同一把细粒度锁，避免只拿到粗粒度写权限的人批量吊销别人的令牌。
func RevokeAccessV2Token(c *gin.Context) {
	id, err := strconv.Atoi(c.Param("id"))
	if err != nil || id <= 0 {
		c.JSON(http.StatusBadRequest, gin.H{"success": false, "message": "invalid token id"})
		return
	}

	actorID := c.GetInt("id")
	if !authz.Can(actorID, c.GetInt("role"), authz.RiskBanAccounts) {
		c.JSON(http.StatusForbidden, gin.H{"success": false, "message": "insufficient permission"})
		return
	}

	var req struct {
		Reason string `json:"reason"`
	}
	_ = c.ShouldBindJSON(&req)
	reason := cleanNote(req.Reason)
	if reason == "" {
		reason = "Revoked from token name farming console"
	}

	// 默认作用域已排除软删令牌；查不到即视为不存在，避免复活已删数据。
	var tok model.Token
	if err := model.DB.Where("id = ?", id).First(&tok).Error; err != nil {
		c.JSON(http.StatusNotFound, gin.H{"success": false, "message": "token not found"})
		return
	}
	if tok.Status == common.TokenStatusDisabled {
		c.JSON(http.StatusConflict, gin.H{"success": false, "message": "token already revoked"})
		return
	}

	if err := model.DB.Model(&model.Token{}).Where("id = ?", id).
		Update("status", common.TokenStatusDisabled).Error; err != nil {
		common.SysError("access_v2: revoke token failed: " + err.Error())
		c.JSON(http.StatusInternalServerError, gin.H{"success": false, "message": "operation failed"})
		return
	}

	// 审计不阻断主流程：吊销已经生效，流水写失败只记日志。
	evidence, _ := json.Marshal(map[string]string{
		"token_id":   strconv.Itoa(id),
		"token_name": tok.Name,
		"user_id":    strconv.Itoa(tok.UserId),
		"actor_id":   strconv.Itoa(actorID),
	})
	audit := model.AccountAccessAudit{
		UserID:     tok.UserId,
		ActorID:    actorID,
		DecisionID: fmt.Sprintf("tok-%d-%d", id, time.Now().UnixNano()),
		Action:     "token_revoke",
		Reason:     reason,
		Source:     "access_v2_panel",
		RuleID:     "manual",
		Before:     fmt.Sprintf("token_status:%d", tok.Status),
		After:      fmt.Sprintf("token_status:%d", common.TokenStatusDisabled),
		Evidence:   string(evidence),
		Version:    1,
		CreatedAt:  time.Now().Unix(),
	}
	if err := model.DB.Create(&audit).Error; err != nil {
		common.SysError("access_v2: write token revoke audit failed: " + err.Error())
	}

	c.JSON(http.StatusOK, gin.H{
		"success": true,
		"data":    gin.H{"id": id, "status": common.TokenStatusDisabled},
	})
}
