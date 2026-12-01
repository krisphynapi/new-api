package main

import (
	"fmt"
	"os"
	"strings"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/model"
)

// 模型基础标签：上下文窗口（K）、输入模态、能力特征。
// 数据口径：厂商公开规格 + 站点实际路由；标注 "(约)" 表示同系列推断值。

type tagRule struct {
	// match 按小写子串匹配模型名
	match    []string
	contains bool
	// exact 精确匹配集合
	exact map[string]bool
	tags  []string
}

var ctxRules = []tagRule{}

func runModelTags(apply bool) {
	model.InitDB()
	common.RedisEnabled = false
	var models []model.Model
	if err := model.DB.Where("deleted_at IS NULL").Find(&models).Error; err != nil {
		fmt.Println("query failed:", err)
		os.Exit(1)
	}
	total := 0
	for _, m := range models {
		tags := model.BuildModelTags(m.ModelName)
		if len(tags) == 0 {
			continue
		}
		tagStr := strings.Join(tags, ",")
		if tagStr == m.Tags {
			continue
		}
		total++
		if apply {
			if err := model.DB.Model(&model.Model{}).Where("id = ?", m.Id).Update("tags", tagStr).Error; err != nil {
				fmt.Println("update failed", m.ModelName, err)
				os.Exit(1)
			}
		}
		if total <= 10 || !apply {
			fmt.Printf("%s -> %s\n", m.ModelName, tagStr)
		}
	}
	fmt.Printf("models_tagged=%d apply=%v\n", total, apply)
}
