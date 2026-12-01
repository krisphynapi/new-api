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
	"strconv"
	"strings"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/model"

	"github.com/gin-gonic/gin"
)

// 提示词库（spec 244）
//
// 用户把自己常用的提示词存起来，按分类/标签管理，
// 正文里可以写 {变量} 占位符，套用时填值即可。

// GetPromptAssets 列出当前用户的提示词资产。
func GetPromptAssets(c *gin.Context) {
	userId := c.GetInt("id")
	category := strings.TrimSpace(c.Query("category"))
	keyword := strings.TrimSpace(c.Query("keyword"))
	assets, err := model.ListPromptAssets(userId, category, keyword)
	if err != nil {
		common.ApiError(c, err)
		return
	}
	categories := map[string]int{}
	for _, asset := range assets {
		if asset.Category != "" {
			categories[asset.Category]++
		}
	}
	common.ApiSuccess(c, gin.H{
		"assets":     assets,
		"categories": categories,
	})
}

// SavePromptAsset 新建或更新一条提示词资产。
func SavePromptAsset(c *gin.Context) {
	userId := c.GetInt("id")
	var asset model.PromptAsset
	if err := c.ShouldBindJSON(&asset); err != nil {
		common.ApiErrorMsg(c, "参数错误")
		return
	}
	if err := model.SavePromptAsset(userId, &asset); err != nil {
		common.ApiErrorMsg(c, err.Error())
		return
	}
	common.ApiSuccess(c, asset)
}

// DeletePromptAsset 删除一条提示词资产。
func DeletePromptAsset(c *gin.Context) {
	userId := c.GetInt("id")
	id, _ := strconv.Atoi(c.Param("id"))
	if id <= 0 {
		common.ApiErrorMsg(c, "无效的ID")
		return
	}
	if err := model.DeletePromptAsset(userId, id); err != nil {
		common.ApiErrorMsg(c, err.Error())
		return
	}
	common.ApiSuccess(c, nil)
}

// UsePromptAsset 记录一次套用（用于「常用提示词」排序）。
func UsePromptAsset(c *gin.Context) {
	userId := c.GetInt("id")
	id, _ := strconv.Atoi(c.Param("id"))
	if id <= 0 {
		common.ApiErrorMsg(c, "无效的ID")
		return
	}
	if err := model.MarkPromptAssetUsed(userId, id); err != nil {
		common.ApiErrorMsg(c, err.Error())
		return
	}
	common.ApiSuccess(c, nil)
}

// GetImageTaskStats 返回当前用户的生图统计（spec 245）。
//
// query: from / to（秒级时间戳，可选）、days（回看天数，默认 7）。
func GetImageTaskStats(c *gin.Context) {
	userId := c.GetInt("id")
	days := 7
	if raw := strings.TrimSpace(c.Query("days")); raw != "" {
		if parsed, err := strconv.Atoi(raw); err == nil && parsed > 0 && parsed <= 90 {
			days = parsed
		}
	}
	from, to := model.ParseImageTaskStatsRange(
		c.Query("from"), c.Query("to"), days)
	stats, err := model.GetImageTaskStats(userId, from, to)
	if err != nil {
		common.ApiError(c, err)
		return
	}
	common.ApiSuccess(c, stats)
}
