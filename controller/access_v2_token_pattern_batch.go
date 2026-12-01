package controller

// access_v2_token_pattern_batch.go —— 「令牌名模板」批量处置接口。
//
// 背景：概况页只给了一张 pattern 分布图表，管理员看到可疑模板却无处处置，
// 只能一条条去「令牌名刷」Tab 检索。这里补一个按模板批量处置的端点：
//   POST /api/account-access/token-patterns/action
//   body: {"pattern":"t_*","kind":"separated_prefix","action":"revoke"|"ban",
//
//          "reason":"...","dry_run":true}
//
// 语义：
//   - revoke = 把该模板下命中的令牌全部置为 Disabled（数据保留、可再启用）
//   - ban    = 把该模板命中的账号全部走 ApplyAccessDecision 停用（唯一入口，对称可恢复）
//   - dry_run 只统计不落库，供前端二次确认弹窗展示影响面
//
// 安全边界：
//   - 复用模板归纳函数 NormalizeTokenName 判定归属，与聚类展示口径完全一致；
//   - 保护账号（有充值/绑定邮箱等正常信号）一律跳过，只计数不处置，避免误伤真实用户；
//   - 管理员/超管账号、操作者本人一律跳过；
//   - 权限要求 risk_ban（与单条吊销、封号同一把细粒度锁）。

import (
	"encoding/json"
	"fmt"
	"net/http"
	"strconv"
	"strings"
	"time"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/model"
	"github.com/QuantumNous/new-api/service"
	"github.com/QuantumNous/new-api/service/authz"
	"github.com/gin-gonic/gin"
)

type tokenPatternBatchReq struct {
	Pattern string `json:"pattern"`
	Kind    string `json:"kind"`
	Action  string `json:"action"`
	Reason  string `json:"reason"`
	DryRun  bool   `json:"dry_run"`
}

type patternTokenRow struct {
	ID          int    `gorm:"column:id"`
	UserID      int    `gorm:"column:user_id"`
	Name        string `gorm:"column:name"`
	Status      int    `gorm:"column:status"`
	CreatedTime int64  `gorm:"column:created_time"`
}

type patternUserRow struct {
	ID        int        `gorm:"column:id"`
	Role      int        `gorm:"column:role"`
	DeletedAt *time.Time `gorm:"column:deleted_at"`
	PreDelete int        `gorm:"column:pre_deleted"`
}

// BatchTokenPatternAction POST /api/account-access/token-patterns/action
func BatchTokenPatternAction(c *gin.Context) {
	var req tokenPatternBatchReq
	if err := c.ShouldBindJSON(&req); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"success": false, "message": "invalid body"})
		return
	}
	req.Pattern = strings.TrimSpace(req.Pattern)
	action := strings.ToLower(strings.TrimSpace(req.Action))
	if req.Pattern == "" {
		c.JSON(http.StatusBadRequest, gin.H{"success": false, "message": "pattern is required"})
		return
	}
	if action != "revoke" && action != "ban" {
		c.JSON(http.StatusBadRequest, gin.H{"success": false, "message": "action must be revoke or ban"})
		return
	}

	actorID := c.GetInt("id")
	if !authz.Can(actorID, c.GetInt("role"), authz.RiskBanAccounts) {
		c.JSON(http.StatusForbidden, gin.H{"success": false, "message": "insufficient permission"})
		return
	}

	// 全量读取令牌名做归一匹配：令牌表通常只有几千行，一次扫描足够快，
	// 且能保证与面板聚类（观察器同函数）口径完全一致。
	rows := []patternTokenRow{}
	if err := model.DB.Model(&model.Token{}).
		Select("id, user_id, name, status, created_time").
		Find(&rows).Error; err != nil {
		common.SysError("access_v2: batch pattern load tokens failed: " + err.Error())
		c.JSON(http.StatusInternalServerError, gin.H{"success": false, "message": "query failed"})
		return
	}

	matched := make([]patternTokenRow, 0, len(rows))
	matchedUsers := map[int]bool{}
	for _, r := range rows {
		kind, pattern := service.NormalizeTokenName(r.Name)
		if pattern != req.Pattern {
			continue
		}
		if req.Kind != "" && string(kind) != req.Kind {
			continue
		}
		matched = append(matched, r)
		matchedUsers[r.UserID] = true
	}

	// 保护账号：有充值/邮箱等正常信号，批量处置一律跳过，只回计数。
	protectedUsers := map[int]bool{}
	for uid := range matchedUsers {
		if service.TokenNameUserProtectedFor(uid) {
			protectedUsers[uid] = true
		}
	}

	result := gin.H{
		"pattern":           req.Pattern,
		"kind":              req.Kind,
		"action":            action,
		"dry_run":           req.DryRun,
		"matched_tokens":    len(matched),
		"matched_users":     len(matchedUsers),
		"protected_users":   len(protectedUsers),
		"affected_tokens":   0,
		"affected_users":    0,
		"skipped_protected": 0,
		"skipped_admin":     0,
		"skipped_self":      0,
		"skipped_deleted":   0,
		"skipped_already":   0,
	}

	if req.DryRun || len(matched) == 0 {
		c.JSON(http.StatusOK, gin.H{"success": true, "data": result})
		return
	}

	reason := cleanNote(req.Reason)
	if reason == "" {
		reason = fmt.Sprintf("Batch %s from token pattern %s", action, req.Pattern)
	}

	if action == "revoke" {
		ids := make([]int, 0, len(matched))
		already := 0
		for _, r := range matched {
			if protectedUsers[r.UserID] {
				continue
			}
			if r.Status == common.TokenStatusDisabled {
				already++
				continue
			}
			ids = append(ids, r.ID)
		}
		revoked := 0
		if len(ids) > 0 {
			if err := model.DB.Model(&model.Token{}).Where("id IN ?", ids).
				Update("status", common.TokenStatusDisabled).Error; err != nil {
				common.SysError("access_v2: batch revoke tokens failed: " + err.Error())
				c.JSON(http.StatusInternalServerError, gin.H{"success": false, "message": "operation failed"})
				return
			}
			revoked = len(ids)
		}
		writePatternBatchAudit(actorID, 0, "token_revoke_batch", req.Pattern, reason,
			fmt.Sprintf("pattern:%s tokens:%d", req.Pattern, revoked),
			map[string]string{
				"pattern":     req.Pattern,
				"kind":        req.Kind,
				"token_count": strconv.Itoa(revoked),
				"actor_id":    strconv.Itoa(actorID),
			})
		result["affected_tokens"] = revoked
		result["skipped_already"] = already
		result["skipped_protected"] = len(protectedUsers)
		c.JSON(http.StatusOK, gin.H{"success": true, "data": result})
		return
	}

	// action == "ban"
	banned := 0
	skippedSelf, skippedProt, skippedDeleted, skippedAdmin := 0, 0, 0, 0
	for uid := range matchedUsers {
		if uid == actorID {
			skippedSelf++
			continue
		}
		if protectedUsers[uid] {
			skippedProt++
			continue
		}
		var u patternUserRow
		if err := model.DB.Table("users").
			Select("id, role, deleted_at, pre_deleted").
			Where("id = ?", uid).Take(&u).Error; err != nil {
			skippedDeleted++
			continue
		}
		if u.DeletedAt != nil || u.PreDelete != 0 {
			skippedDeleted++
			continue
		}
		if u.Role >= common.RoleAdminUser {
			skippedAdmin++
			continue
		}
		if _, err := model.ApplyAccessDecision(model.AccessDecision{
			UserID: uid, ActorID: actorID, Action: model.AccessDisable,
			Reason: reason, Source: "access_v2_pattern_batch", RuleID: "manual",
			Evidence: map[string]string{
				"pattern":  req.Pattern,
				"kind":     req.Kind,
				"actor_id": strconv.Itoa(actorID),
			},
		}); err != nil {
			common.SysError("access_v2: batch ban user failed: " + err.Error())
			continue
		}
		banned++
	}
	result["affected_users"] = banned
	result["skipped_self"] = skippedSelf
	result["skipped_protected"] = skippedProt
	result["skipped_deleted"] = skippedDeleted
	result["skipped_admin"] = skippedAdmin
	c.JSON(http.StatusOK, gin.H{"success": true, "data": result})
}

// writePatternBatchAudit 写一条汇总审计；失败只记日志，不阻断已生效的处置。
func writePatternBatchAudit(actorID, userID int, action, pattern, reason, after string, evidence map[string]string) {
	ev, _ := json.Marshal(evidence)
	audit := model.AccountAccessAudit{
		UserID:     userID,
		ActorID:    actorID,
		DecisionID: fmt.Sprintf("pat-%d-%d", actorID, time.Now().UnixNano()),
		Action:     action,
		Reason:     reason,
		Source:     "access_v2_panel",
		RuleID:     "manual",
		Before:     fmt.Sprintf("pattern:%s", pattern),
		After:      after,
		Evidence:   string(ev),
		Version:    1,
		CreatedAt:  time.Now().Unix(),
	}
	if err := model.DB.Create(&audit).Error; err != nil {
		common.SysError("access_v2: write pattern batch audit failed: " + err.Error())
	}
}
