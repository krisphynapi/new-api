package main

import (
	"encoding/json"
	"fmt"
	"os"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/model"
)

// pricingChanges 通过官方定价事务写入，保证校验、锁与缓存刷新一致。
func pricingChanges(changes []model.ModelPricingChange) {
	model.InitDB()
	common.RedisEnabled = false
	model.InitOptionMap()
	if len(changes) == 0 {
		fmt.Println("no changes")
		return
	}
	if err := model.UpdateModelPricing(changes); err != nil {
		fmt.Println("apply failed:", err)
		os.Exit(1)
	}
	names := make([]string, 0, len(changes))
	for _, c := range changes {
		names = append(names, c.ModelName)
	}
	b, _ := json.Marshal(names)
	fmt.Println("applied", string(b))
}
