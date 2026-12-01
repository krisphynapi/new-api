package controller

// access_v2_api.go —— 风控重构后的统一管理面板后端接口。
//
// 设计：所有「封/解封」都必须经过 model.ApplyAccessDecision 的唯一入口，
// 不再有任何旁路 UPDATE。总闸是 v2 引擎的唯一开关（默认全 shadow），
// 关闭时 Evaluate 强制只观察；IP 封禁不再作为登录/面板准入闸门。
//
// 所有写操作都要求管理员权限（路由层 AdminAuth + RequirePermission），并落审计。

import (
	"net/http"
	"sort"
	"strconv"
	"strings"
	"sync"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/model"
	"github.com/QuantumNous/new-api/service/authz"
	"github.com/gin-gonic/gin"
	"gorm.io/gorm"
)

// ── 总闸（进程内，默认全 shadow；不写 options，避免动到生产配置）──

var accessV2GateNote struct {
	sync.RWMutex
	note string // 备注只做展示；enforce 的唯一事实源是 accessV2Engine().MasterGate()
}

func getAccessV2GateNote() string {
	accessV2GateNote.RLock()
	defer accessV2GateNote.RUnlock()
	return accessV2GateNote.note
}

func setAccessV2GateNote(note string) {
	accessV2GateNote.Lock()
	defer accessV2GateNote.Unlock()
	accessV2GateNote.note = note
}

// GetAccessV2Gate GET /api/account-access/gate
func GetAccessV2Gate(c *gin.Context) {
	enforce := accessV2Engine().MasterGate()
	c.JSON(http.StatusOK, gin.H{
		"success": true,
		"data": gin.H{
			"enforce":     enforce,
			"mode":        gateMode(enforce),
			"note":        getAccessV2GateNote(),
			"persisted":   false, // 进程内状态：重启/多实例不共享，必须如实告知
			"description": "Master gate off forces every rule to shadow (observe only).",
		},
	})
}

func gateMode(enforce bool) string {
	if enforce {
		return "enforce_ready"
	}
	return "shadow"
}

// SetAccessV2Gate PUT /api/account-access/gate  body: {"enforce":bool,"note":string}
// enforce 用 *bool：缺字段必须 400，不能静默当成 false 把总闸关掉。
func SetAccessV2Gate(c *gin.Context) {
	var req struct {
		Enforce *bool  `json:"enforce"`
		Note    string `json:"note"`
	}
	if err := c.ShouldBindJSON(&req); err != nil || req.Enforce == nil {
		c.JSON(http.StatusBadRequest, gin.H{"success": false, "message": "invalid body: enforce is required"})
		return
	}
	oldGate := accessV2Engine().MasterGate()
	oldNote := getAccessV2GateNote()
	accessV2Engine().SetMasterGate(*req.Enforce)
	note := cleanNote(req.Note)
	setAccessV2GateNote(note)
	actor := c.GetInt("id")
	// 全局配置变更用 UserID=0，避免把管理员自己的账号当成「被处置对象」，
	// 也避免污染用户列表「封禁原因」的按 uid 聚合。
	if _, err := model.ApplyAccessDecision(model.AccessDecision{
		UserID: 0, ActorID: actor, Action: model.AccessAllow,
		Reason:   "gate set to " + gateMode(*req.Enforce),
		Source:   "access_v2_gate",
		Evidence: map[string]string{"enforce": strconv.FormatBool(*req.Enforce), "note": note, "actor_id": strconv.Itoa(actor)},
	}); err != nil {
		common.SysError("access_v2: gate change audit failed: " + err.Error())
		// 回滚到修改前的真实值，而不是目标值的反值（幂等 PUT 时两者不同）。
		accessV2Engine().SetMasterGate(oldGate)
		setAccessV2GateNote(oldNote)
		c.JSON(http.StatusInternalServerError, gin.H{"success": false, "message": "audit failed"})
		return
	}
	c.JSON(http.StatusOK, gin.H{"success": true, "data": gin.H{"enforce": *req.Enforce}})
}

// ── 封禁用户管理（唯一入口，对称）──

// ListAccessV2Accounts GET /api/account-access/accounts?status=disabled|enabled|all&page=&size=&keyword=
func ListAccessV2Accounts(c *gin.Context) {
	status := c.Query("status")
	if status != "" && status != "disabled" && status != "enabled" && status != "all" {
		c.JSON(http.StatusBadRequest, gin.H{"success": false, "message": "invalid status"})
		return
	}
	page, _ := strconv.Atoi(c.DefaultQuery("page", "1"))
	size, _ := strconv.Atoi(c.DefaultQuery("size", "20"))
	if page < 1 || page > 1_000_000 {
		page = 1
	}
	if size < 1 || size > 100 {
		size = 20
	}
	keyword := strings.TrimSpace(c.Query("keyword"))
	if r := []rune(keyword); len(r) > 64 {
		keyword = string(r[:64])
	}
	var users []struct {
		ID       int    `gorm:"column:id" json:"id"`
		Username string `gorm:"column:username" json:"username"`
		Status   int    `gorm:"column:status" json:"status"`
		Remark   string `gorm:"column:remark" json:"remark"`
		Role     int    `gorm:"column:role" json:"role"`
	}
	q := model.DB.Table("users").Select("id, username, status, remark, role").
		Where("deleted_at IS NULL")
	switch status {
	case "disabled":
		q = q.Where("status <> ?", common.UserStatusEnabled)
	case "enabled":
		q = q.Where("status = ?", common.UserStatusEnabled)
	}
	if keyword != "" {
		q = q.Where("username LIKE ?", "%"+keyword+"%")
	}
	var total int64
	if err := q.Count(&total).Error; err != nil {
		common.SysError("access_v2: list accounts count failed: " + err.Error())
		c.JSON(http.StatusInternalServerError, gin.H{"success": false, "message": "query failed"})
		return
	}
	if err := q.Order("id DESC").Offset((page - 1) * size).Limit(size).Scan(&users).Error; err != nil {
		common.SysError("access_v2: list accounts failed: " + err.Error())
		c.JSON(http.StatusInternalServerError, gin.H{"success": false, "message": "query failed"})
		return
	}
	out := make([]gin.H, 0, len(users))
	for _, u := range users {
		out = append(out, gin.H{
			"id": u.ID, "username": u.Username, "status": u.Status,
			"enabled": u.Status == common.UserStatusEnabled, "reason": u.Remark, "role": u.Role,
		})
	}
	c.JSON(http.StatusOK, gin.H{"success": true, "data": out, "total": total, "page": page, "size": size})
}

// SetAccessV2Account POST /api/account-access/accounts  body: {"id":..,"enable":bool,"reason":string}
//
// 安全：enable 用 *bool（缺字段不能静默封号）；禁止停用管理员/root/自己；
// 目标用户必须真实存在且未软删（ApplyAccessDecision 事务内还会再校验一次）。
func SetAccessV2Account(c *gin.Context) {
	var req struct {
		ID     int    `json:"id"`
		Enable *bool  `json:"enable"`
		Reason string `json:"reason"`
	}
	if err := c.ShouldBindJSON(&req); err != nil || req.ID <= 0 || req.Enable == nil {
		c.JSON(http.StatusBadRequest, gin.H{"success": false, "message": "invalid body: id and enable are required"})
		return
	}
	actorID := c.GetInt("id")
	// 目标校验对 enable / disable 都生效，且用 First + ErrRecordNotFound 正确判不存在。
	var target struct {
		Role      int            `gorm:"column:role"`
		DeletedAt gorm.DeletedAt `gorm:"column:deleted_at"`
		PreDelete int            `gorm:"column:pre_deleted"`
	}
	if err := model.DB.Table("users").
		Select("role, deleted_at, pre_deleted").
		Where("id = ?", req.ID).Take(&target).Error; err != nil {
		c.JSON(http.StatusNotFound, gin.H{"success": false, "message": "user not found"})
		return
	}
	if target.DeletedAt.Valid || target.PreDelete != 0 {
		c.JSON(http.StatusBadRequest, gin.H{"success": false, "message": "deleted or pre-deleted user"})
		return
	}
	if !*req.Enable {
		if req.ID == actorID {
			c.JSON(http.StatusForbidden, gin.H{"success": false, "message": "cannot disable your own account"})
			return
		}
		if target.Role >= common.RoleAdminUser {
			c.JSON(http.StatusForbidden, gin.H{"success": false, "message": "cannot disable admin or root account"})
			return
		}
	}
	// 按后果细分权限：解封属于经济授予（恢复资产），比封禁更敏感。
	needed := authz.RiskBanAccounts
	if *req.Enable {
		needed = authz.RiskUnbanAccounts
	}
	if !authz.Can(actorID, c.GetInt("role"), needed) {
		c.JSON(http.StatusForbidden, gin.H{"success": false, "message": "insufficient permission"})
		return
	}
	action := model.AccessDisable
	if *req.Enable {
		action = model.AccessEnable
	}
	reason := cleanNote(req.Reason)
	st, err := model.ApplyAccessDecision(model.AccessDecision{
		UserID: req.ID, ActorID: actorID, Action: action, Reason: reason,
		Source: "access_v2_panel", RuleID: "manual",
		Evidence: map[string]string{"actor_id": strconv.Itoa(actorID)},
	})
	if err != nil {
		common.SysError("access_v2: apply account decision failed: " + err.Error())
		c.JSON(http.StatusInternalServerError, gin.H{"success": false, "message": "operation failed"})
		return
	}
	c.JSON(http.StatusOK, gin.H{"success": true, "data": st})
}

// ── 封禁 IP（只读历史；不作为准入闸门）──

type accessV2IPRow struct {
	ID      int    `gorm:"column:id" json:"id"`
	Value   string `gorm:"column:value" json:"value"`
	Reason  string `gorm:"column:reason" json:"reason"`
	Created int64  `gorm:"column:created_at" json:"created_at"`
}

// ListAccessV2IPs GET /api/account-access/ips
func ListAccessV2IPs(c *gin.Context) {
	// 旧表在新部署里根本不存在（已不再 AutoMigrate），这是正常的降级而非 DB 故障。
	if !model.DB.Migrator().HasTable("risk_blocks") {
		c.JSON(http.StatusOK, gin.H{
			"success": true, "data": []accessV2IPRow{},
			"legacy_available": false,
			"note":             "Legacy blocklist table is absent; IP blocking is no longer an access gate.",
		})
		return
	}
	rows := []accessV2IPRow{}
	if err := model.DB.Table("risk_blocks").
		Select("id, value, reason, created_at").
		Where("kind = ?", "ip").Order("id DESC").Limit(200).Scan(&rows).Error; err != nil {
		common.SysError("access_v2: read legacy ip history failed: " + err.Error())
		c.JSON(http.StatusInternalServerError, gin.H{"success": false, "message": "query failed"})
		return
	}
	c.JSON(http.StatusOK, gin.H{
		"success": true, "data": rows, "legacy_available": true,
		"note": "Read-only history; IP blocking is no longer an access gate.",
	})
}

// GetAccessV2Audit GET /api/account-access/audit?limit=&ids=1,2,3
//
// ids 供用户列表「封禁原因」列一次取回整页账号；只取状态变更（disable/enable），
// 排除 allow 噪声。按 id 分别取最近 N 条再合并，保证每个 id 都不会被
// 其它账号的流水挤出结果（不用方言相关的窗口函数）。
func GetAccessV2Audit(c *gin.Context) {
	limit, _ := strconv.Atoi(c.DefaultQuery("limit", "50"))
	if limit < 1 || limit > 200 {
		limit = 50
	}
	raw := strings.TrimSpace(c.Query("ids"))
	if raw == "" {
		rows := []model.AccountAccessAudit{}
		if err := model.DB.Model(&model.AccountAccessAudit{}).
			Order("id DESC").Limit(limit).Find(&rows).Error; err != nil {
			common.SysError("access_v2: read audit failed: " + err.Error())
			c.JSON(http.StatusInternalServerError, gin.H{"success": false, "message": "query failed"})
			return
		}
		c.JSON(http.StatusOK, gin.H{"success": true, "data": rows, "truncated": len(rows) == limit})
		return
	}
	if len(raw) > 2000 {
		c.JSON(http.StatusBadRequest, gin.H{"success": false, "message": "ids too long"})
		return
	}
	ids := make([]int, 0, 16)
	seen := map[int]bool{}
	for _, part := range strings.Split(raw, ",") {
		id, err := strconv.Atoi(strings.TrimSpace(part))
		if err != nil || id <= 0 {
			c.JSON(http.StatusBadRequest, gin.H{"success": false, "message": "invalid ids"})
			return
		}
		if !seen[id] {
			seen[id] = true
			ids = append(ids, id)
		}
		if len(ids) > 100 {
			c.JSON(http.StatusBadRequest, gin.H{"success": false, "message": "too many ids"})
			return
		}
	}
	// 每个 uid 各自 LIMIT perUser：窗口函数在三方言支持度不一，而任何
	// 全局 LIMIT（哪怕 5000）都会让「流水特别多的一个账号」把同页其它账号
	// 全部挤出。ids 上限 100、每次走 idx_aaa_user 索引，总行数 ≤ 1000。
	const perUser = 10
	rows := make([]model.AccountAccessAudit, 0, len(ids)*perUser)
	truncated := false
	for _, uid := range ids {
		batch := []model.AccountAccessAudit{}
		// 多取 1 条来准确判断「确实还有更早数据被截断」，
		// 避免恰好 10 条时误报 truncated。
		if err := model.DB.Model(&model.AccountAccessAudit{}).
			Where("user_id = ? AND action IN ?", uid, []string{"disable", "enable"}).
			Order("id DESC").Limit(perUser + 1).Find(&batch).Error; err != nil {
			common.SysError("access_v2: read per-user audit failed: " + err.Error())
			c.JSON(http.StatusInternalServerError, gin.H{"success": false, "message": "query failed"})
			return
		}
		if len(batch) > perUser {
			truncated = true
			batch = batch[:perUser]
		}
		rows = append(rows, batch...)
	}
	sort.Slice(rows, func(i, j int) bool { return rows[i].ID > rows[j].ID })
	c.JSON(http.StatusOK, gin.H{"success": true, "data": rows, "truncated": truncated})
}
