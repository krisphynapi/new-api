package controller

import (
	"errors"
	"fmt"
	"strconv"
	"time"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/model"

	"github.com/gin-gonic/gin"
	"gorm.io/gorm"
)

// 市场手动记账：支付回调之外的收入/支出录入。统计里单列，不混订单 GMV。
const marketLedgerPageSize = 20

type marketLedgerPayload struct {
	Direction *int   `json:"direction"`
	Amount    *int64 `json:"amount"`
	Note      string `json:"note"`
}

type marketLedgerTotals struct {
	IncomeAll    int64 `json:"income_all"`
	ExpenseAll   int64 `json:"expense_all"`
	IncomeToday  int64 `json:"income_today"`
	ExpenseToday int64 `json:"expense_today"`
}

func readMarketLedgerTotals(dayStart int64) (marketLedgerTotals, error) {
	var totals marketLedgerTotals
	err := model.DB.Model(&model.MarketLedgerEntry{}).Select(`
		COALESCE(SUM(CASE WHEN direction = 0 THEN amount ELSE 0 END), 0) AS income_all,
		COALESCE(SUM(CASE WHEN direction = 1 THEN amount ELSE 0 END), 0) AS expense_all,
		COALESCE(SUM(CASE WHEN direction = 0 AND created_at >= ? THEN amount ELSE 0 END), 0) AS income_today,
		COALESCE(SUM(CASE WHEN direction = 1 AND created_at >= ? THEN amount ELSE 0 END), 0) AS expense_today`,
		dayStart, dayStart).Scan(&totals).Error
	if err == nil && (totals.IncomeAll > common.MaxWalletQuota || totals.ExpenseAll > common.MaxWalletQuota) {
		err = errors.New("market ledger totals exceed the safe integer range")
	}
	return totals, err
}

// AdminListMarketLedger GET /api/market/admin/ledger?p=
func AdminListMarketLedger(c *gin.Context) {
	page, _ := strconv.Atoi(c.DefaultQuery("p", "1"))
	if page < 1 {
		page = 1
	}
	var total int64
	if err := model.DB.Model(&model.MarketLedgerEntry{}).Count(&total).Error; err != nil {
		common.ApiError(c, err)
		return
	}
	lastPage := int(max(0, total-1)/marketLedgerPageSize) + 1
	page = min(page, lastPage)
	var entries []model.MarketLedgerEntry
	if err := model.DB.Order("id DESC").Limit(marketLedgerPageSize).
		Offset((page - 1) * marketLedgerPageSize).Find(&entries).Error; err != nil {
		common.ApiError(c, err)
		return
	}
	// 汇总：全部与今日的收入/支出
	now := time.Now()
	dayStart := time.Date(now.Year(), now.Month(), now.Day(), 0, 0, 0, 0, now.Location()).Unix()
	totals, err := readMarketLedgerTotals(dayStart)
	if err != nil {
		common.ApiError(c, err)
		return
	}
	ids := make([]int, 0, len(entries))
	for _, e := range entries {
		ids = append(ids, e.CreatedBy)
	}
	adminNames := map[int]string{}
	if len(ids) > 0 {
		adminNames = marketUsernames(ids)
	}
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
		"income_all": totals.IncomeAll, "expense_all": totals.ExpenseAll,
		"income_today": totals.IncomeToday, "expense_today": totals.ExpenseToday,
	})
}

// AdminCreateMarketLedger POST /api/market/admin/ledger
// {direction: 0|1, amount: 额度, note: 备注}
func AdminCreateMarketLedger(c *gin.Context) {
	var req marketLedgerPayload
	if err := common.DecodeJson(c.Request.Body, &req); err != nil {
		common.ApiErrorT(c, "Invalid request")
		return
	}
	if req.Direction == nil || (*req.Direction != 0 && *req.Direction != 1) || req.Amount == nil {
		common.ApiErrorT(c, "Invalid parameters")
		return
	}
	if *req.Amount <= 0 {
		common.ApiErrorT(c, "Amount must be greater than 0")
		return
	}
	if *req.Amount > common.MaxWalletQuota {
		common.ApiErrorT(c, "Invalid parameters")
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
	if err := model.DB.Transaction(func(tx *gorm.DB) error {
		if err := tx.Create(&entry).Error; err != nil {
			return err
		}
		return tx.Create(&model.MarketAdminLog{
			Actor: entry.CreatedBy, Action: "ledger.create", CreatedAt: entry.CreatedAt,
			Detail: fmt.Sprintf("id=%d direction=%d amount=%d", entry.Id, entry.Direction, entry.Amount),
		}).Error
	}); err != nil {
		common.ApiError(c, err)
		return
	}
	common.ApiSuccess(c, gin.H{"id": entry.Id})
}

// AdminDeleteMarketLedger DELETE /api/market/admin/ledger/:id
func AdminDeleteMarketLedger(c *gin.Context) {
	id, _ := strconv.Atoi(c.Param("id"))
	if id <= 0 {
		common.ApiErrorT(c, "Invalid ID")
		return
	}
	err := model.DB.Transaction(func(tx *gorm.DB) error {
		var entry model.MarketLedgerEntry
		if err := tx.First(&entry, id).Error; err != nil {
			return err
		}
		if err := tx.Delete(&entry).Error; err != nil {
			return err
		}
		return tx.Create(&model.MarketAdminLog{
			Actor: c.GetInt("id"), Action: "ledger.delete", CreatedAt: time.Now().Unix(),
			Detail: fmt.Sprintf("id=%d direction=%d amount=%d", entry.Id, entry.Direction, entry.Amount),
		}).Error
	})
	if err != nil {
		common.ApiError(c, err)
		return
	}
	common.ApiSuccess(c, gin.H{"ok": true})
}
