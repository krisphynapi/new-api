package controller

import (
	"strconv"
	"time"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/model"

	"github.com/gin-gonic/gin"
)

// 市场手动记账：支付回调之外的收入/支出录入。统计里单列，不混订单 GMV。
const (
	marketLedgerMaxAmount = 1 << 62 // 防溢出，正常记账远小于此
	marketLedgerPageSize  = 20
)

type marketLedgerPayload struct {
	Direction *int   `json:"direction"`
	Amount    *int64 `json:"amount"`
	Note      string `json:"note"`
}

// AdminListMarketLedger GET /api/market/admin/ledger?p=
func AdminListMarketLedger(c *gin.Context) {
	page, _ := strconv.Atoi(c.DefaultQuery("p", "1"))
	if page < 1 {
		page = 1
	}
	var total int64
	q := model.DB.Model(&model.MarketLedgerEntry{})
	q.Count(&total)
	var entries []model.MarketLedgerEntry
	if err := q.Order("id DESC").Limit(marketLedgerPageSize).
		Offset((page - 1) * marketLedgerPageSize).Find(&entries).Error; err != nil {
		common.ApiError(c, err)
		return
	}
	// 汇总：全部与今日的收入/支出
	now := time.Now()
	dayStart := time.Date(now.Year(), now.Month(), now.Day(), 0, 0, 0, 0, now.Location()).Unix()
	var incomeAll, expenseAll, incomeToday, expenseToday int64
	model.DB.Model(&model.MarketLedgerEntry{}).Where("direction = 0").
		Select("COALESCE(SUM(amount),0)").Scan(&incomeAll)
	model.DB.Model(&model.MarketLedgerEntry{}).Where("direction = 1").
		Select("COALESCE(SUM(amount),0)").Scan(&expenseAll)
	model.DB.Model(&model.MarketLedgerEntry{}).Where("direction = 0 AND created_at >= ?", dayStart).
		Select("COALESCE(SUM(amount),0)").Scan(&incomeToday)
	model.DB.Model(&model.MarketLedgerEntry{}).Where("direction = 1 AND created_at >= ?", dayStart).
		Select("COALESCE(SUM(amount),0)").Scan(&expenseToday)
	adminNames := marketUsernames(func() []int {
		ids := make([]int, 0, len(entries))
		for _, e := range entries {
			ids = append(ids, e.CreatedBy)
		}
		return ids
	}())
	items := make([]gin.H, 0, len(entries))
	for _, e := range entries {
		items = append(items, gin.H{
			"id": e.Id, "direction": e.Direction, "amount": e.Amount,
			"note": e.Note, "created_by": e.CreatedBy,
			"created_by_name": adminNames[e.CreatedBy],
			"created_at":      e.CreatedAt,
		})
	}
	common.ApiSuccess(c, gin.H{
		"items": items, "total": total, "page": page, "page_size": marketLedgerPageSize,
		"income_all": incomeAll, "expense_all": expenseAll,
		"income_today": incomeToday, "expense_today": expenseToday,
	})
}

// AdminCreateMarketLedger POST /api/market/admin/ledger
// {direction: 0|1, amount: 额度, note: 备注}
func AdminCreateMarketLedger(c *gin.Context) {
	var req marketLedgerPayload
	if err := common.DecodeJson(c.Request.Body, &req); err != nil {
		common.ApiErrorMsg(c, "参数解析失败")
		return
	}
	if req.Direction == nil || req.Amount == nil {
		common.ApiErrorMsg(c, "方向与金额必填")
		return
	}
	if *req.Direction != 0 && *req.Direction != 1 {
		common.ApiErrorMsg(c, "方向只能是收入(0)或支出(1)")
		return
	}
	if *req.Amount <= 0 || *req.Amount > marketLedgerMaxAmount {
		common.ApiErrorMsg(c, "金额必须大于 0")
		return
	}
	note := []rune(req.Note)
	if len(note) > 300 {
		note = note[:300]
	}
	entry := model.MarketLedgerEntry{
		Direction: *req.Direction,
		Amount:    *req.Amount,
		Note:      string(note),
		CreatedBy: c.GetInt("id"),
		CreatedAt: time.Now().Unix(),
	}
	if err := model.DB.Create(&entry).Error; err != nil {
		common.ApiError(c, err)
		return
	}
	model.RecordLog(c.GetInt("id"), model.LogTypeSystem, common.NewMessage(
		"市场手动记账：方向 "+strconv.Itoa(entry.Direction)+" 金额 "+strconv.FormatInt(entry.Amount, 10)))
	common.ApiSuccess(c, gin.H{"id": entry.Id})
}

// AdminDeleteMarketLedger DELETE /api/market/admin/ledger/:id
func AdminDeleteMarketLedger(c *gin.Context) {
	id, _ := strconv.Atoi(c.Param("id"))
	if id <= 0 {
		common.ApiErrorMsg(c, "无效的记录")
		return
	}
	res := model.DB.Delete(&model.MarketLedgerEntry{}, id)
	if res.Error != nil {
		common.ApiError(c, res.Error)
		return
	}
	if res.RowsAffected == 0 {
		common.ApiErrorMsg(c, "记录不存在")
		return
	}
	model.RecordLog(c.GetInt("id"), model.LogTypeSystem, common.NewMessage("市场手动记账删除，记录 "+strconv.Itoa(id)))
	common.ApiSuccess(c, gin.H{"ok": true})
}
