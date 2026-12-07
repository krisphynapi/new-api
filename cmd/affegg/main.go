package main

import (
	"flag"
	"fmt"
	"os"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/logger"
	"github.com/QuantumNous/new-api/model"
	_ "github.com/QuantumNous/new-api/setting/operation_setting"
)

type inviterRow struct {
	Id            int
	Cnt           int
	User          string
	Credited      int
	CreditedQuota int
}

func main() {
	if len(os.Args) > 1 && os.Args[1] == "modeltags" {
		runModelTags(len(os.Args) > 2 && os.Args[2] == "-apply")
		return
	}
	if len(os.Args) > 1 && os.Args[1] == "groupmodels" {
		runGroupModelsProbe()
		return
	}
	if len(os.Args) > 1 && os.Args[1] == "predelete" {
		runPreDeleteProbe()
		return
	}
	if len(os.Args) > 1 && os.Args[1] == "userstats" {
		runUserStatsProbe()
		return
	}
	if len(os.Args) > 1 && os.Args[1] == "eggfix" {
		runEggFix(len(os.Args) > 2 && os.Args[2] == "-apply")
		return
	}
	if len(os.Args) > 1 && os.Args[1] == "pricing" {
		applyPricing := len(os.Args) > 2 && os.Args[2] == "-apply"
		runPricing(applyPricing)
		return
	}
	if len(os.Args) > 1 && os.Args[1] == "clawback" {
		applyClaw := len(os.Args) > 2 && os.Args[2] == "-apply"
		runClawback(applyClaw)
		return
	}
	apply := flag.Bool("apply", false, "actually credit inviters")
	claw := flag.Bool("clawback", false, "claw back the per-invite over-grant")
	eggsPerInvite := flag.Int("eggs", 3, "eggs per inviter")
	flag.Parse()

	if *claw {
		clawbackMain()
		return
	}
	model.InitDB()
	if err := model.InitLogDB(); err != nil {
		fmt.Println("log db init failed:", err)
		os.Exit(1)
	}
	common.RedisEnabled = false
	common.QuotaPerUnit = 500000
	unit := int(common.QuotaPerUnit)

	var rows []inviterRow
	err := model.DB.Raw(`
		SELECT u.inviter_id AS id, COUNT(*) AS cnt, COALESCE(i.username,'') AS "user",
		       COALESCE((SELECT COUNT(*) FROM logs l WHERE l.user_id = u.inviter_id AND l.content LIKE '邀请奖励补发%'), 0) AS credited,
		       COALESCE((SELECT SUM(quota) FROM logs l WHERE l.user_id = u.inviter_id AND l.content LIKE '邀请奖励补发%'), 0) AS credited_quota
		FROM users u LEFT JOIN users i ON i.id = u.inviter_id
		WHERE u.inviter_id > 0 AND u.deleted_at IS NULL
		GROUP BY u.inviter_id, i.username ORDER BY cnt DESC`).Scan(&rows).Error
	if err != nil {
		fmt.Println("query failed:", err)
		os.Exit(1)
	}
	total := 0
	per := *eggsPerInvite
	for _, r := range rows {
		amt := per * unit
		total += amt
		fmt.Printf("id=%d user=%s invites=%d eggs=%d quota=%d credited_before=%d\n", r.Id, r.User, r.Cnt, per, amt, r.CreditedQuota)
	}
	fmt.Printf("inviters=%d quota_total=%d\n", len(rows), total)
	if !*apply {
		fmt.Println("dry-run only")
		return
	}

	skipped := 0
	for _, r := range rows {
		amt := per * unit
		if amt <= 0 {
			continue
		}
		if r.CreditedQuota == amt {
			fmt.Printf("skip id=%d already correct=%d\n", r.Id, r.CreditedQuota)
			skipped++
			continue
		}
		delta := amt - r.CreditedQuota
		if delta < 0 {
			if err := model.DecreaseUserQuota(r.Id, -delta, true); err != nil {
				fmt.Printf("clawback user %d failed: %v\n", r.Id, err)
				os.Exit(1)
			}
			model.RecordLog(r.Id, model.LogTypeSystem, common.NewMessage(fmt.Sprintf("邀请奖励口径调整扣回 %s（原按邀请人数发放，改为每位邀请者 %d 个鸡蛋）", logger.LogQuota(-delta), per)))
			fmt.Printf("clawback id=%d quota=%d\n", r.Id, -delta)
			continue
		}
		if r.CreditedQuota > 0 {
			if err := model.IncreaseUserQuota(r.Id, delta, true); err != nil {
				fmt.Printf("topup user %d failed: %v\n", r.Id, err)
				os.Exit(1)
			}
			model.RecordLog(r.Id, model.LogTypeSystem, common.NewMessage(fmt.Sprintf("邀请奖励补发差额 %s（调整为每位邀请者 %d 个鸡蛋）", logger.LogQuota(delta), per)))
			fmt.Printf("topup id=%d quota=%d\n", r.Id, delta)
			continue
		}
		id := r.Id
		if err := model.IncreaseUserQuota(id, amt, true); err != nil {
			fmt.Printf("credit user %d failed: %v\n", id, err)
			os.Exit(1)
		}
		model.RecordLog(id, model.LogTypeSystem, common.NewMessage(fmt.Sprintf("邀请奖励补发 %s（邀请奖励，每位邀请者 %d 个鸡蛋）", logger.LogQuota(amt), per)))
		fmt.Printf("credited id=%d quota=%d\n", id, amt)
	}
	fmt.Printf("skipped=%d\n", skipped)
}
