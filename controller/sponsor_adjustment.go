package controller

// 赞助榜手动调账（spec 039）
//
//	用户：GET    /api/rankings/sponsors                  赞助榜（可带 start/end 时间段）
//	管理：GET    /api/rankings/sponsor/search_user?q=     选账号搜索（RootAuth）
//	      POST   /api/rankings/sponsor/adjust             提交调账（RootAuth）
//	      GET    /api/rankings/sponsor/adjustments?user_id= 调账明细（RootAuth）
//	      DELETE /api/rankings/sponsor/adjustment/:id     撤销调账（RootAuth）
//
// 业务背景：线下赞助（私信转账等）不走支付网关，不会进 top_ups，因此不出现在赞助榜。
// 管理员需要手动计入某用户，并标注**赞助时间点**（spec 049 起由时间段改为时间点），
// 保证统计口径一致。
//
// 三种操作语义：
//   - add      增加：新增一条 amount = +X 的调整记录
//   - subtract 减少：新增一条 amount = -X 的调整记录
//   - set      覆盖：把该用户「赞助总额」设为 X —— 内部换算成差额一条
//     （X − 真实充值额 − 已有调整额），差额为 0 时不落库
//
// 统计口径：赞助榜总额 = top_ups（成功单） + sponsor_adjustments（见 model.GetSponsorTotals）。
// 不直接改写 top_ups，保证支付流水可审计。

import (
	"math"
	"strconv"
	"strings"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/logger"
	"github.com/QuantumNous/new-api/model"
	"github.com/QuantumNous/new-api/service"

	"github.com/gin-gonic/gin"
)

const (
	// sponsorAdjustMaxAbsAmount 单笔调整绝对值上限，防误操作与浮点溢出。
	sponsorAdjustMaxAbsAmount = 10_000_000.0
	// sponsorAdjustMaxNoteLen 备注长度上限。
	sponsorAdjustMaxNoteLen = 200
)

// parseQueryTimestamp 解析查询参数里的 unix 秒（空 / 非法 / 负数 → 0，表示不限制）。
func parseQueryTimestamp(c *gin.Context, key string) int64 {
	raw := strings.TrimSpace(c.Query(key))
	if raw == "" {
		return 0
	}
	value, err := strconv.ParseInt(raw, 10, 64)
	if err != nil || value < 0 {
		return 0
	}
	return value
}

// GetSponsorRankings 赞助榜（支持自定义时间段筛选，spec 039）。
//
// start / end 为 unix 秒，任一为 0 表示该侧不限制。
func GetSponsorRankings(c *gin.Context) {
	startTime := parseQueryTimestamp(c, "start")
	endTime := parseQueryTimestamp(c, "end")
	if startTime > 0 && endTime > 0 && startTime > endTime {
		startTime, endTime = endTime, startTime
	}
	rows, err := service.GetSponsors(startTime, endTime)
	if err != nil {
		common.ApiError(c, err)
		return
	}
	common.ApiSuccess(c, gin.H{
		"items":        rows,
		"total":        len(rows),
		"period_start": startTime,
		"period_end":   endTime,
	})
}

// SearchSponsorUsers 管理端「选择账号」用的用户搜索（用户名 / ID / 邮箱）。
func SearchSponsorUsers(c *gin.Context) {
	keyword := c.Query("q")
	users, err := model.SearchUsersForSponsor(keyword, 20)
	if err != nil {
		common.ApiError(c, err)
		return
	}
	items := make([]map[string]any, 0, len(users))
	for i := range users {
		items = append(items, map[string]any{
			"id":           users[i].Id,
			"username":     users[i].Username,
			"display_name": users[i].DisplayName,
			"email":        users[i].Email,
			"avatar":       users[i].Avatar,
			"github_id":    users[i].GitHubId,
		})
	}
	common.ApiSuccess(c, gin.H{"items": items, "total": len(items)})
}

type sponsorAdjustRequest struct {
	UserId int     `json:"user_id"`
	Mode   string  `json:"mode"` // add / subtract / set（spec 075 起前端只用 set=覆盖）
	Amount float64 `json:"amount"`
	// Count 仅 mode=set 有意义：覆盖后的「赞助次数」（spec 075）。
	Count       int    `json:"count"`
	PeriodStart int64  `json:"period_start"`
	PeriodEnd   int64  `json:"period_end"`
	Note        string `json:"note"`
}

// AdjustSponsor 提交赞助榜手动调账（spec 039）。
func AdjustSponsor(c *gin.Context) {
	var req sponsorAdjustRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		common.ApiErrorMsg(c, "请求格式不正确")
		return
	}
	if req.UserId <= 0 {
		common.ApiErrorMsg(c, "请选择要调整的账号")
		return
	}
	mode := strings.TrimSpace(strings.ToLower(req.Mode))
	if mode != "add" && mode != "subtract" && mode != "set" {
		common.ApiErrorMsg(c, "操作类型仅支持 增加 / 减少 / 覆盖")
		return
	}
	if math.IsNaN(req.Amount) || math.IsInf(req.Amount, 0) {
		common.ApiErrorMsg(c, "金额不合法")
		return
	}
	if req.Amount < 0 {
		common.ApiErrorMsg(c, "金额必须为正数（减少请选择「减少」操作）")
		return
	}
	if req.Amount > sponsorAdjustMaxAbsAmount {
		common.ApiErrorMsg(c, "单笔金额过大")
		return
	}
	if mode != "set" && req.Amount == 0 {
		common.ApiErrorMsg(c, "金额必须大于 0")
		return
	}
	// 赞助时间（spec 049）：语义已从「时间段」改为「时间点」。
	//
	// 前端只提供**一个**时间输入（datetime-local），提交时把同一个时间戳
	// 同时写入 period_start 与 period_end（两者相等 = 这是一个时间点）。
	//
	// 这里刻意**保留对区间格式的兼容**（start != end 也接受）：
	//   - 历史数据里有区间格式的记录，编辑/重放时不应被拒；
	//   - 统计口径（区间是否有交集）对「点」与「区间」同样成立，
	//     所以后端无需区分两种形态。
	//
	// 校验规则：
	//   - 允许留空（0/0 = 不指定时间）；
	//   - 填了则必须成对（不允许只有 start 没有 end）；
	//   - start 不能晚于 end。
	if (req.PeriodStart > 0) != (req.PeriodEnd > 0) {
		common.ApiErrorMsg(c, "赞助时间需填写完整")
		return
	}
	if req.PeriodStart > 0 && req.PeriodStart > req.PeriodEnd {
		common.ApiErrorMsg(c, "赞助时间不合法")
		return
	}
	note := strings.TrimSpace(req.Note)
	if len([]rune(note)) > sponsorAdjustMaxNoteLen {
		common.ApiErrorMsg(c, "备注过长（最多 200 字）")
		return
	}

	target, err := model.GetUserById(req.UserId, false)
	if err != nil || target == nil {
		common.ApiErrorMsg(c, "账号不存在")
		return
	}

	realTotal, err := model.GetSponsorRealTotalByUser(req.UserId)
	if err != nil {
		common.ApiError(c, err)
		return
	}
	adjustTotal, err := model.GetSponsorAdjustmentTotalByUser(req.UserId)
	if err != nil {
		common.ApiError(c, err)
		return
	}

	if req.Count < 0 || req.Count > 1000000 {
		common.ApiErrorMsg(c, "赞助次数不合法")
		return
	}

	// spec 075：`set`（覆盖）不再算差额，直接落一条**裁定值**记录：
	//   Amount = 目标总金额（绝对值），Count = 目标次数，Mode = "set"。
	//   榜单侧看到 mode='set' 就用它当最终值，且会**排除**该用户的真实支付/其它调账，
	//   于是之后再有真实回调也不会翻倍（老板遇到的正是这个问题）。
	if mode == "set" {
		operatorId := c.GetInt("id")
		operatorName := c.GetString("username")
		if operatorName == "" {
			if operator, opErr := model.GetUserById(operatorId, false); opErr == nil && operator != nil {
				operatorName = operator.Username
			}
		}
		adj := &model.SponsorAdjustment{
			UserId:       req.UserId,
			Amount:       req.Amount,
			Mode:         "set",
			Count:        req.Count,
			PeriodStart:  req.PeriodStart,
			PeriodEnd:    req.PeriodEnd,
			Note:         note,
			OperatorId:   operatorId,
			OperatorName: operatorName,
		}
		if err := model.CreateSponsorAdjustment(adj); err != nil {
			common.ApiError(c, err)
			return
		}
		service.InvalidateRankingsCache()
		targetName := ""
		if target, tErr := model.GetUserById(req.UserId, false); tErr == nil && target != nil {
			targetName = target.Username
		}
		logger.LogInfo(c, "sponsor override user="+strconv.Itoa(req.UserId)+
			" amount="+strconv.FormatFloat(req.Amount, 'f', -1, 64)+
			" count="+strconv.Itoa(req.Count))
		recordManageAuditFor(c, req.UserId, "sponsor.adjust", map[string]any{
			"id":           adj.Id,
			"username":     targetName,
			"operation":    "set",
			"amount":       req.Amount,
			"count":        req.Count,
			"period_start": req.PeriodStart,
			"period_end":   req.PeriodEnd,
			"note":         note,
		})
		common.ApiSuccess(c, gin.H{
			"changed":      true,
			"id":           adj.Id,
			"mode":         "set",
			"real_total":   realTotal,
			"adjust_total": adjustTotal,
			"total":        req.Amount,
			"times":        req.Count,
		})
		return
	}

	// 换算成一条差额记录（增加 / 减少，保留兼容）。
	var delta float64
	switch mode {
	case "add":
		delta = req.Amount
	case "subtract":
		delta = -req.Amount
	}

	if math.Abs(delta) < 1e-9 {
		// 无变化：不落库，直接返回当前状态（避免留下 0 元噪音记录）。
		common.ApiSuccess(c, gin.H{
			"changed":      false,
			"real_total":   realTotal,
			"adjust_total": adjustTotal,
			"total":        realTotal + adjustTotal,
		})
		return
	}

	operatorId := c.GetInt("id")
	operatorName := c.GetString("username")
	if operatorName == "" {
		if operator, opErr := model.GetUserById(operatorId, false); opErr == nil && operator != nil {
			operatorName = operator.Username
		}
	}

	adj := &model.SponsorAdjustment{
		UserId:       req.UserId,
		Amount:       delta,
		Mode:         mode,
		PeriodStart:  req.PeriodStart,
		PeriodEnd:    req.PeriodEnd,
		Note:         note,
		OperatorId:   operatorId,
		OperatorName: operatorName,
	}
	if err := model.CreateSponsorAdjustment(adj); err != nil {
		common.ApiError(c, err)
		return
	}

	// 调账后清排行榜缓存，否则最长 5 分钟内榜单不刷新。
	service.InvalidateRankingsCache()

	logger.LogInfo(c, "sponsor adjust user="+strconv.Itoa(req.UserId)+" mode="+mode+
		" delta="+strconv.FormatFloat(delta, 'f', -1, 64))

	// 审计留痕（spec 042）：赞助额度是「线下收款后手工记账」，直接影响榜单金额，
	// 必须可审计（谁、给谁、加/减/覆盖多少、覆盖哪个时间段）。
	targetName := ""
	if target, tErr := model.GetUserById(req.UserId, false); tErr == nil && target != nil {
		targetName = target.Username
	}
	recordManageAuditFor(c, req.UserId, "sponsor.adjust", map[string]any{
		"id":           adj.Id,
		"username":     targetName,
		"operation":    mode,
		"amount":       delta,
		"period_start": req.PeriodStart,
		"period_end":   req.PeriodEnd,
		"note":         note,
	})

	common.ApiSuccess(c, gin.H{
		"changed":      true,
		"id":           adj.Id,
		"delta":        delta,
		"real_total":   realTotal,
		"adjust_total": adjustTotal + delta,
		"total":        realTotal + adjustTotal + delta,
	})
}

// ListSponsorAdjustments 某用户的调账明细（可撤销）。
func ListSponsorAdjustments(c *gin.Context) {
	userId, err := strconv.Atoi(strings.TrimSpace(c.Query("user_id")))
	if err != nil || userId <= 0 {
		common.ApiErrorMsg(c, "user_id 不合法")
		return
	}
	rows, err := model.ListSponsorAdjustmentsByUser(userId, 50)
	if err != nil {
		common.ApiError(c, err)
		return
	}
	common.ApiSuccess(c, gin.H{"items": rows, "total": len(rows)})
}

// DeleteSponsorAdjustment 撤销某条调账记录。
func DeleteSponsorAdjustment(c *gin.Context) {
	id, err := strconv.Atoi(strings.TrimSpace(c.Param("id")))
	if err != nil || id <= 0 {
		common.ApiErrorMsg(c, "记录不存在")
		return
	}
	row, err := model.GetSponsorAdjustmentById(id)
	if err != nil || row == nil {
		common.ApiErrorMsg(c, "记录不存在")
		return
	}
	if err := model.DeleteSponsorAdjustment(id); err != nil {
		common.ApiError(c, err)
		return
	}
	service.InvalidateRankingsCache()
	logger.LogInfo(c, "sponsor adjust revoked id="+strconv.Itoa(id))
	revokeName := ""
	if target, tErr := model.GetUserById(row.UserId, false); tErr == nil && target != nil {
		revokeName = target.Username
	}
	recordManageAuditFor(c, row.UserId, "sponsor.adjustment_revoke", map[string]any{
		"id":       id,
		"username": revokeName,
		"amount":   row.Amount,
	})
	common.ApiSuccess(c, nil)
}

// GetSponsorOverview 全量赞助总览（spec 045，仅 root）。
//
// 老板需求：赞助管理页要把所有赞助都列出来（线下手动的 + 真实充值的），
// 能看到谁赞助了几次，并能就地调整。
//
// 返回字段：充值金额/笔数、调账金额/笔数、合计金额/笔数 + 用户头像。
// 不做时间段筛选、不做正数过滤（详见 model.GetAllSponsorOverview 注释）。
func GetSponsorOverview(c *gin.Context) {
	rows, err := model.GetAllSponsorOverview()
	if err != nil {
		common.ApiError(c, err)
		return
	}
	common.ApiSuccess(c, gin.H{"items": rows, "total": len(rows)})
}
