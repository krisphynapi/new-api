package main

import (
	"fmt"
	"os"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/logger"
	"github.com/QuantumNous/new-api/model"
)

// runEggFix 把「按邀请人数多发」的部分扣回：脚本累计净加 2*Cnt+3 蛋，
// 目标 3 蛋，扣回 2*Cnt 蛋（1 蛋 = 500000 quota）。
func runEggFix(apply bool) {
	model.InitDB()
	if err := model.InitLogDB(); err != nil {
		fmt.Println("log db init failed:", err)
		os.Exit(1)
	}
	common.RedisEnabled = false
	const egg = 500000

	type row struct {
		Id  int
		Cnt int
	}
	var rows []row
	if err := model.DB.Raw(`
		SELECT u.inviter_id AS id, COUNT(*) AS cnt
		FROM users u
		WHERE u.inviter_id > 0 AND u.deleted_at IS NULL
		GROUP BY u.inviter_id ORDER BY cnt DESC`).Scan(&rows).Error; err != nil {
		fmt.Println("query failed:", err)
		os.Exit(1)
	}
	total := 0
	for _, r := range rows {
		total += r.Cnt * 2 * egg
	}
	fmt.Printf("inviters=%d clawback_total=%d\n", len(rows), total)
	if !apply {
		fmt.Println("dry-run only")
		return
	}
	for _, r := range rows {
		amt := r.Cnt * 2 * egg
		if amt <= 0 {
			continue
		}
		if err := model.DecreaseUserQuota(r.Id, amt, true); err != nil {
			fmt.Printf("clawback user %d failed: %v\n", r.Id, err)
			os.Exit(1)
		}
		model.RecordLog(r.Id, model.LogTypeSystem, common.NewMessage(fmt.Sprintf("邀请奖励纠错：扣回按邀请人数误发的 %s（每人应得 3 个鸡蛋）", logger.LogQuota(amt))))
		fmt.Printf("clawback id=%d invited=%d quota=%d\n", r.Id, r.Cnt, amt)
	}
	fmt.Println("done")
}
