/*
Copyright (C) 2023-2026 QuantumNous

This program is free software: you can redistribute it and/or modify
it under the terms of the GNU Affero General Public License as
published by the Free Software Foundation, either version 3 of the
License, or (at your option) any later version.

This program is distributed in the hope that it will be useful,
but WITHOUT ANY WARRANTY; without even the implied warranty of
MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE. See the
GNU Affero General Public License for more details.

You should have received a copy of the GNU Affero General Public License
along with this program. If not, see <https://www.gnu.org/licenses/>.

For commercial licensing, please contact support@quantumnous.com
*/
package controller

import (
	"sort"
	"strconv"
	"strings"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/model"

	"github.com/gin-gonic/gin"
)

// 商品与支付的「订单流水」需要同时展示两类收入：
//   - subscription：订阅订单（subscription_orders）
//   - topup：钱包在线充值（top_ups）
//
// 之前前端默认只展示订阅订单，而线上实际收入几乎全部来自充值，
// 导致管理员打开页面只看到「暂无订单」，误以为支付没有记录。
//
// 这里提供一个合并视图：两类记录统一成同一结构，按创建时间倒序分页。
// 实现上分别查询两张表后在 Go 侧合并排序（不写 UNION 原始 SQL），
// 以保证 SQLite / MySQL / PostgreSQL 行为一致。

const unifiedOrderScanLimit = 2000

type unifiedOrderRow struct {
	Kind            string  `json:"kind"` // subscription | topup
	Id              int     `json:"id"`
	TradeNo         string  `json:"trade_no"`
	UserId          int     `json:"user_id"`
	Username        string  `json:"username"`
	PlanId          int     `json:"plan_id"`
	PlanTitle       string  `json:"plan_title"`
	Money           float64 `json:"money"`
	Amount          int64   `json:"amount"`
	PaymentMethod   string  `json:"payment_method"`
	PaymentProvider string  `json:"payment_provider"`
	Status          string  `json:"status"`
	CreateTime      int64   `json:"create_time"`
	CompleteTime    int64   `json:"complete_time"`
}

// AdminListUnifiedOrders 返回订阅订单与充值记录的合并流水。
//
// 查询参数：
//
//	kind      all | subscription | topup（默认 all）
//	status    状态过滤（success/pending/failed/expired）
//	keyword   订单号 / 用户名 / 邮箱
//	p         页码（默认 1）
//	page_size 每页条数（默认 20，上限 200）
func AdminListUnifiedOrders(c *gin.Context) {
	page, _ := strconv.Atoi(c.DefaultQuery("p", "1"))
	if page < 1 {
		page = 1
	}
	pageSize, _ := strconv.Atoi(c.DefaultQuery("page_size", "20"))
	if pageSize <= 0 || pageSize > 200 {
		pageSize = 20
	}

	kind := strings.ToLower(strings.TrimSpace(c.Query("kind")))
	if kind != "subscription" && kind != "topup" {
		kind = "all"
	}
	status := strings.TrimSpace(c.Query("status"))
	keyword := strings.TrimSpace(c.Query("keyword"))

	rows := make([]unifiedOrderRow, 0, 64)

	if kind == "all" || kind == "subscription" {
		subs, err := queryUnifiedSubscriptionOrders(status, keyword)
		if err != nil {
			common.ApiError(c, err)
			return
		}
		rows = append(rows, subs...)
	}

	if kind == "all" || kind == "topup" {
		tops, err := queryUnifiedTopUps(status, keyword)
		if err != nil {
			common.ApiError(c, err)
			return
		}
		rows = append(rows, tops...)
	}

	// 时间倒序；同一时间戳按 kind 再按 id 稳定排序，保证分页不抖动。
	sort.SliceStable(rows, func(i, j int) bool {
		if rows[i].CreateTime != rows[j].CreateTime {
			return rows[i].CreateTime > rows[j].CreateTime
		}
		if rows[i].Kind != rows[j].Kind {
			return rows[i].Kind < rows[j].Kind
		}
		return rows[i].Id > rows[j].Id
	})

	total := len(rows)
	start := (page - 1) * pageSize
	if start > total {
		start = total
	}
	end := start + pageSize
	if end > total {
		end = total
	}
	pageRows := rows[start:end]

	common.ApiSuccess(c, gin.H{
		"items":     pageRows,
		"total":     total,
		"page":      page,
		"page_size": pageSize,
	})
}

func queryUnifiedSubscriptionOrders(status, keyword string) ([]unifiedOrderRow, error) {
	tx := model.DB.Table("subscription_orders AS o").
		Joins("LEFT JOIN users AS u ON u.id = o.user_id").
		Joins("LEFT JOIN subscription_plans AS p ON p.id = o.plan_id")

	if status != "" {
		tx = tx.Where("o.status = ?", status)
	}
	if keyword != "" {
		like := "%" + keyword + "%"
		tx = tx.Where(
			"o.trade_no LIKE ? OR u.username LIKE ? OR u.email LIKE ? OR u.display_name LIKE ?",
			like, like, like, like,
		)
	}

	var out []struct {
		Id              int
		TradeNo         string
		UserId          int
		Username        string
		PlanId          int
		PlanTitle       string
		Money           float64
		PaymentMethod   string
		PaymentProvider string
		Status          string
		CreateTime      int64
		CompleteTime    int64
	}
	if err := tx.Select(
		"o.id, o.trade_no, o.user_id, COALESCE(u.username, '') AS username, " +
			"o.plan_id, COALESCE(p.title, '') AS plan_title, o.money, " +
			"o.payment_method, o.payment_provider, o.status, o.create_time, o.complete_time",
	).Order("o.create_time desc").Limit(unifiedOrderScanLimit).Scan(&out).Error; err != nil {
		return nil, err
	}

	rows := make([]unifiedOrderRow, 0, len(out))
	for _, o := range out {
		rows = append(rows, unifiedOrderRow{
			Kind:            "subscription",
			Id:              o.Id,
			TradeNo:         o.TradeNo,
			UserId:          o.UserId,
			Username:        o.Username,
			PlanId:          o.PlanId,
			PlanTitle:       o.PlanTitle,
			Money:           o.Money,
			PaymentMethod:   o.PaymentMethod,
			PaymentProvider: o.PaymentProvider,
			Status:          o.Status,
			CreateTime:      o.CreateTime,
			CompleteTime:    o.CompleteTime,
		})
	}
	return rows, nil
}

func queryUnifiedTopUps(status, keyword string) ([]unifiedOrderRow, error) {
	tx := model.DB.Table("top_ups AS t").
		Joins("LEFT JOIN users AS u ON u.id = t.user_id")

	if status != "" {
		tx = tx.Where("t.status = ?", status)
	}
	if keyword != "" {
		like := "%" + keyword + "%"
		tx = tx.Where(
			"t.trade_no LIKE ? OR u.username LIKE ? OR u.email LIKE ? OR u.display_name LIKE ?",
			like, like, like, like,
		)
	}

	var out []struct {
		Id              int
		TradeNo         string
		UserId          int
		Username        string
		Amount          int64
		Money           float64
		PaymentMethod   string
		PaymentProvider string
		Status          string
		CreateTime      int64
		CompleteTime    int64
	}
	if err := tx.Select(
		"t.id, t.trade_no, t.user_id, COALESCE(u.username, '') AS username, " +
			"t.amount, t.money, t.payment_method, t.payment_provider, " +
			"t.status, t.create_time, t.complete_time",
	).Order("t.create_time desc").Limit(unifiedOrderScanLimit).Scan(&out).Error; err != nil {
		return nil, err
	}

	rows := make([]unifiedOrderRow, 0, len(out))
	for _, o := range out {
		rows = append(rows, unifiedOrderRow{
			Kind:            "topup",
			Id:              o.Id,
			TradeNo:         o.TradeNo,
			UserId:          o.UserId,
			Username:        o.Username,
			Amount:          o.Amount,
			Money:           o.Money,
			PaymentMethod:   o.PaymentMethod,
			PaymentProvider: o.PaymentProvider,
			Status:          o.Status,
			CreateTime:      o.CreateTime,
			CompleteTime:    o.CompleteTime,
		})
	}
	return rows, nil
}
