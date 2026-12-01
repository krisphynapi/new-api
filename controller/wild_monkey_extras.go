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

	"github.com/gin-gonic/gin"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/model"
	"github.com/QuantumNous/new-api/service"
)

// 注入中心第二批：请求级参数映射、调试抓包、运营内置提示词。

// ---------------------------------------------------------------------------
// 参数映射规则（用户侧，按渠道绑定）
// ---------------------------------------------------------------------------

// wildMonkeyChannelFor 校验渠道确实属于当前用户，避免越权操作别人渠道下的规则。
func wildMonkeyChannelFor(c *gin.Context) (*model.WildMonkeyChannel, int, bool) {
	userId := c.GetInt("id")
	channelId, err := strconv.Atoi(c.Param("id"))
	if err != nil || channelId <= 0 {
		common.ApiErrorMsg(c, "渠道 id 不合法")
		return nil, 0, false
	}
	ch, err := model.GetWildMonkeyChannel(userId, channelId)
	if err != nil {
		common.ApiErrorMsg(c, "渠道不存在")
		return nil, 0, false
	}
	return ch, channelId, true
}

// GetWildMonkeyRules 列出某渠道的参数映射规则。
func GetWildMonkeyRules(c *gin.Context) {
	ch, channelId, ok := wildMonkeyChannelFor(c)
	if !ok {
		return
	}
	rules, err := model.ListWildMonkeyRules(ch.UserId, channelId)
	if err != nil {
		common.ApiError(c, err)
		return
	}
	if rules == nil {
		rules = []*model.WildMonkeyRule{}
	}
	common.ApiSuccess(c, gin.H{"items": rules})
}

// PostWildMonkeyRule 新建一条参数映射规则。
func PostWildMonkeyRule(c *gin.Context) {
	ch, channelId, ok := wildMonkeyChannelFor(c)
	if !ok {
		return
	}
	var body struct {
		Path    string `json:"path"`
		Op      string `json:"op"`
		Value   string `json:"value"`
		Sort    int    `json:"sort"`
		Enabled *bool  `json:"enabled"`
	}
	if err := c.ShouldBindJSON(&body); err != nil {
		common.ApiErrorMsg(c, "请求参数不合法")
		return
	}
	if strings.TrimSpace(body.Path) == "" {
		common.ApiErrorMsg(c, "路径不能为空")
		return
	}
	if !model.IsValidWildMonkeyRuleOp(body.Op) {
		common.ApiErrorMsg(c, "不支持的操作类型")
		return
	}
	// 路径合法性在写入时就校验，别等用户发了几百次请求才发现规则写错了。
	if _, err := service_parseRulePath(body.Path); err != nil {
		common.ApiErrorMsg(c, err.Error())
		return
	}

	count, err := model.CountWildMonkeyRules(ch.UserId, channelId)
	if err != nil {
		common.ApiError(c, err)
		return
	}
	if count >= model.WildMonkeyMaxRulesPerChannel {
		common.ApiError(c, model.ErrWildMonkeyRuleCap)
		return
	}

	enabled := true
	if body.Enabled != nil {
		enabled = *body.Enabled
	}
	rule := &model.WildMonkeyRule{
		UserId:    ch.UserId,
		ChannelId: channelId,
		Path:      strings.TrimSpace(body.Path),
		Op:        body.Op,
		Value:     body.Value,
		Sort:      body.Sort,
		Enabled:   enabled,
	}
	if err := model.CreateWildMonkeyRule(rule); err != nil {
		common.ApiError(c, err)
		return
	}
	common.ApiSuccess(c, rule)
}

// PutWildMonkeyRule 修改一条参数映射规则。
func PutWildMonkeyRule(c *gin.Context) {
	ch, channelId, ok := wildMonkeyChannelFor(c)
	if !ok {
		return
	}
	ruleId, err := strconv.Atoi(c.Param("ruleId"))
	if err != nil || ruleId <= 0 {
		common.ApiErrorMsg(c, "规则 id 不合法")
		return
	}
	var body struct {
		Path    string `json:"path"`
		Op      string `json:"op"`
		Value   string `json:"value"`
		Sort    int    `json:"sort"`
		Enabled *bool  `json:"enabled"`
	}
	if err := c.ShouldBindJSON(&body); err != nil {
		common.ApiErrorMsg(c, "请求参数不合法")
		return
	}
	if strings.TrimSpace(body.Path) == "" {
		common.ApiErrorMsg(c, "路径不能为空")
		return
	}
	if !model.IsValidWildMonkeyRuleOp(body.Op) {
		common.ApiErrorMsg(c, "不支持的操作类型")
		return
	}
	if _, err := service_parseRulePath(body.Path); err != nil {
		common.ApiErrorMsg(c, err.Error())
		return
	}
	enabled := true
	if body.Enabled != nil {
		enabled = *body.Enabled
	}
	rule := &model.WildMonkeyRule{
		Id:      ruleId,
		Path:    strings.TrimSpace(body.Path),
		Op:      body.Op,
		Value:   body.Value,
		Sort:    body.Sort,
		Enabled: enabled,
	}
	if err := model.UpdateWildMonkeyRule(ch.UserId, channelId, rule); err != nil {
		common.ApiError(c, err)
		return
	}
	common.ApiSuccess(c, gin.H{"id": ruleId})
}

// DeleteWildMonkeyRule 删除一条参数映射规则。
func DeleteWildMonkeyRule(c *gin.Context) {
	ch, channelId, ok := wildMonkeyChannelFor(c)
	if !ok {
		return
	}
	ruleId, err := strconv.Atoi(c.Param("ruleId"))
	if err != nil || ruleId <= 0 {
		common.ApiErrorMsg(c, "规则 id 不合法")
		return
	}
	if err := model.DeleteWildMonkeyRule(ch.UserId, channelId, ruleId); err != nil {
		common.ApiError(c, err)
		return
	}
	common.ApiSuccess(c, gin.H{"id": ruleId})
}

// ---------------------------------------------------------------------------
// 调试抓包（用户侧）
// ---------------------------------------------------------------------------

// GetWildMonkeyCaptures 分页查询某渠道（或全部渠道）的抓包。
func GetWildMonkeyCaptures(c *gin.Context) {
	userId := c.GetInt("id")
	channelId, _ := strconv.Atoi(c.DefaultQuery("channel_id", "0"))
	page, _ := strconv.Atoi(c.DefaultQuery("page", "1"))
	pageSize, _ := strconv.Atoi(c.DefaultQuery("page_size", "20"))

	result, err := model.ListWildMonkeyCaptures(userId, channelId, page, pageSize)
	if err != nil {
		common.ApiError(c, err)
		return
	}
	// 列表不返回请求体/响应体正文：一页 20 条每条 256KB 会把响应撑爆，
	// 也让用户在长列表里根本没法扫。要看正文点进详情。
	for _, item := range result.Items {
		item.BodyIn = ""
		item.BodyOut = ""
		item.RespBody = ""
	}
	common.ApiSuccess(c, result)
}

// GetWildMonkeyCapture 取单条抓包详情（含完整请求体 / 响应体）。
func GetWildMonkeyCapture(c *gin.Context) {
	userId := c.GetInt("id")
	captureId, err := strconv.Atoi(c.Param("captureId"))
	if err != nil || captureId <= 0 {
		common.ApiErrorMsg(c, "抓包 id 不合法")
		return
	}
	item, err := model.GetWildMonkeyCapture(userId, captureId)
	if err != nil {
		common.ApiErrorMsg(c, "抓包记录不存在")
		return
	}
	common.ApiSuccess(c, item)
}

// DeleteWildMonkeyCapture 删除单条抓包。
func DeleteWildMonkeyCapture(c *gin.Context) {
	userId := c.GetInt("id")
	captureId, err := strconv.Atoi(c.Param("captureId"))
	if err != nil || captureId <= 0 {
		common.ApiErrorMsg(c, "抓包 id 不合法")
		return
	}
	if err := model.DeleteWildMonkeyCapture(userId, captureId); err != nil {
		common.ApiError(c, err)
		return
	}
	common.ApiSuccess(c, gin.H{"id": captureId})
}

// ClearWildMonkeyCaptures 清空抓包（可限定渠道）。
func ClearWildMonkeyCaptures(c *gin.Context) {
	userId := c.GetInt("id")
	channelId, _ := strconv.Atoi(c.DefaultQuery("channel_id", "0"))
	if err := model.ClearWildMonkeyCaptures(userId, channelId); err != nil {
		common.ApiError(c, err)
		return
	}
	common.ApiSuccess(c, gin.H{"cleared": true})
}

// ---------------------------------------------------------------------------
// 内置提示词：用户端只读列表
// ---------------------------------------------------------------------------

// GetWildMonkeyPresets 返回运营配置的、启用中的内置提示词，供用户单选。
func GetWildMonkeyPresets(c *gin.Context) {
	presets, err := model.ListEnabledWildMonkeyPresets()
	if err != nil {
		common.ApiError(c, err)
		return
	}
	if presets == nil {
		presets = []*model.WildMonkeyPreset{}
	}
	common.ApiSuccess(c, gin.H{"items": presets})
}

// ---------------------------------------------------------------------------
// 内置提示词：运营看板维护
// ---------------------------------------------------------------------------

// AdminListWildMonkeyPresets 列出全部预设（含停用）。
func AdminListWildMonkeyPresets(c *gin.Context) {
	presets, err := model.ListWildMonkeyPresets()
	if err != nil {
		common.ApiError(c, err)
		return
	}
	if presets == nil {
		presets = []*model.WildMonkeyPreset{}
	}
	common.ApiSuccess(c, gin.H{"items": presets})
}

// AdminPostWildMonkeyPreset 新增一条内置提示词。
func AdminPostWildMonkeyPreset(c *gin.Context) {
	var body struct {
		Name    string `json:"name"`
		Summary string `json:"summary"`
		Prompt  string `json:"prompt"`
		Sort    int    `json:"sort"`
		Enabled *bool  `json:"enabled"`
	}
	if err := c.ShouldBindJSON(&body); err != nil {
		common.ApiErrorMsg(c, "请求参数不合法")
		return
	}
	enabled := true
	if body.Enabled != nil {
		enabled = *body.Enabled
	}
	p := &model.WildMonkeyPreset{
		Name:      strings.TrimSpace(body.Name),
		Summary:   strings.TrimSpace(body.Summary),
		Prompt:    body.Prompt,
		Sort:      body.Sort,
		Enabled:   enabled,
		CreatedBy: c.GetInt("id"),
	}
	if err := model.CreateWildMonkeyPreset(p); err != nil {
		common.ApiError(c, err)
		return
	}
	common.ApiSuccess(c, p)
}

// AdminPutWildMonkeyPreset 修改一条内置提示词。
func AdminPutWildMonkeyPreset(c *gin.Context) {
	id, err := strconv.Atoi(c.Param("presetId"))
	if err != nil || id <= 0 {
		common.ApiErrorMsg(c, "预设 id 不合法")
		return
	}
	existing, err := model.GetWildMonkeyPreset(id)
	if err != nil {
		common.ApiErrorMsg(c, "预设不存在")
		return
	}
	var body struct {
		Name    string `json:"name"`
		Summary string `json:"summary"`
		Prompt  string `json:"prompt"`
		Sort    int    `json:"sort"`
		Enabled *bool  `json:"enabled"`
	}
	if err := c.ShouldBindJSON(&body); err != nil {
		common.ApiErrorMsg(c, "请求参数不合法")
		return
	}
	existing.Name = strings.TrimSpace(body.Name)
	existing.Summary = strings.TrimSpace(body.Summary)
	existing.Prompt = body.Prompt
	existing.Sort = body.Sort
	if body.Enabled != nil {
		existing.Enabled = *body.Enabled
	}
	if err := model.UpdateWildMonkeyPreset(existing); err != nil {
		common.ApiError(c, err)
		return
	}
	common.ApiSuccess(c, existing)
}

// AdminDeleteWildMonkeyPreset 删除一条内置提示词（引用它的渠道会自动解绑）。
func AdminDeleteWildMonkeyPreset(c *gin.Context) {
	id, err := strconv.Atoi(c.Param("presetId"))
	if err != nil || id <= 0 {
		common.ApiErrorMsg(c, "预设 id 不合法")
		return
	}
	if err := model.DeleteWildMonkeyPreset(id); err != nil {
		common.ApiError(c, err)
		return
	}
	common.ApiSuccess(c, gin.H{"id": id})
}

// service_parseRulePath 合法性校验统一走 service 的解析器，
// 避免 controller 和引擎各写一份路径语法。
func service_parseRulePath(path string) (struct{}, error) {
	_, err := service.ParseWildMonkeyRulePath(path)
	return struct{}{}, err
}
