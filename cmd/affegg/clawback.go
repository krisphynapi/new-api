package main

import (
	"fmt"
	"os"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/logger"
	"github.com/QuantumNous/new-api/model"
)

type clawRow struct {
	Id   int
	Cnt  int
	User string
}

func clawbackMain() {
	runClawback(false)
}

func runClawback(apply bool) {
	model.InitDB()
	if err := model.InitLogDB(); err != nil {
		fmt.Println("log db init failed:", err)
		os.Exit(1)
	}
	common.RedisEnabled = false
	unit := 500000

	var rows []clawRow
	err := model.DB.Raw(`
		SELECT u.inviter_id AS id, COUNT(*) AS cnt, COALESCE(i.username,'') AS "user"
		FROM users u LEFT JOIN users i ON i.id = u.inviter_id
		WHERE u.inviter_id > 0 AND u.deleted_at IS NULL
		GROUP BY u.inviter_id, i.username ORDER BY cnt DESC`).Scan(&rows).Error
	if err != nil {
		fmt.Println("query failed:", err)
		os.Exit(1)
	}
	total := 0
	for _, r := range rows {
		total += r.Cnt * unit
	}
	fmt.Printf("inviters=%d clawback_total=%d\n", len(rows), total)
	if !apply {
		fmt.Println("dry-run only")
		return
	}
	for _, r := range rows {
		amt := r.Cnt * unit
		if err := model.DecreaseUserQuota(r.Id, amt, true); err != nil {
			fmt.Printf("clawback user %d failed: %v\n", r.Id, err)
			os.Exit(1)
		}
		model.RecordLog(r.Id, model.LogTypeSystem, common.NewMessage(fmt.Sprintf("邀请奖励口径纠正：扣回按邀请人数多发的 %s 额度，保留每位邀请者 3 个鸡蛋", logger.LogQuota(amt))))
		fmt.Printf("clawback id=%d invites=%d quota=%d\n", r.Id, r.Cnt, amt)
	}
}
