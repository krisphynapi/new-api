/*
Copyright (C) 2023-2026 QuantumNous

This program is free software: you can redistribute it and/or modify
it under the terms of the GNU Affero General Public License as
published by the Free Software Foundation, either version 3 of the License, or
(at your option) any later version.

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
	"fmt"
	"net/http"
	"strconv"
	"strings"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/model"
	"github.com/QuantumNous/new-api/service"
	"github.com/gin-gonic/gin"
)

// 野生猴子（Wild Monkey）用户侧控制器。
//
// 隔离原则：这个控制器是「野生猴子」业务线唯一的用户入口，
// 所有数据都落在 wild_monkey_* 表里，与主站其它业务零共享。

// wildMonkeyChannelView 返回给前端的渠道视图。
// 注意：上游 Key 只给尾 4 位提示，不回读明文（用户自己填的，安全性考虑）。
func wildMonkeyChannelView(ch *model.WildMonkeyChannel) gin.H {
	return gin.H{
		"id":            ch.Id,
		"name":          ch.Name,
		"upstream":      ch.Upstream,
		"key_hint":      ch.UpstreamKeyHint,
		"access_key":    ch.AccessKeyPrefix,
		"strip_mode":    ch.StripMode,
		"inject_prompt": ch.InjectPrompt,
		"inject_mode":   ch.InjectMode,
		"preset_id":     ch.PresetId,
		"debug_capture": ch.DebugCapture,
		"enabled":       ch.Enabled,
		"requests":      ch.Requests,
		"traffic_in":    ch.TrafficIn,
		"traffic_out":   ch.TrafficOut,
		"quota_used":    ch.QuotaConsumed,
		"last_used_at":  ch.LastUsedAt,
		"created_at":    ch.CreatedAt,
	}
}

// GetWildMonkeyInfo 野生猴子主页：空间状态 + 渠道列表 + 用量汇总 + 计费说明。
func GetWildMonkeyInfo(c *gin.Context) {
	userId := c.GetInt("id")
	space, err := model.GetWildMonkeySpace(userId)
	if err != nil && err != model.ErrWildMonkeySpaceNotFound {
		common.ApiError(c, err)
		return
	}
	channels, err := model.ListWildMonkeyChannels(userId)
	if err != nil {
		common.ApiError(c, err)
		return
	}
	views := make([]gin.H, 0, len(channels))
	for _, ch := range channels {
		views = append(views, wildMonkeyChannelView(&ch))
	}
	summary, err := model.WildMonkeyUserSummary(userId)
	if err != nil {
		common.ApiError(c, err)
		return
	}
	c.JSON(http.StatusOK, gin.H{
		"success": true,
		"data": gin.H{
			"has_space": space != nil,
			"channels":  views,
			"summary":   summary,
			"pricing": gin.H{
				"price_per_gb": model.WildMonkeyPricePerGB,
				"price_text":   service.WildMonkeyPricePerGBText(),
				"currency":     service.WildMonkeyQuotaDisplayType(),
				"max_channels": model.WildMonkeyMaxChannelsPerUser,
				"description":  "按上下行流量合计计费，请求前预扣、结束后按实际字节结算，多退少补。",
			},
			// label/desc 返回 **i18n key**，由前端翻译 —— 后端硬编码中文的话，
			// 英文界面下拉里会显示中文。
			"strip_modes": []gin.H{
				{"value": model.WildMonkeyStripModeSecurity, "label": "Strip platform safety rules", "desc": "Remove injected compliance/ban rules only; your own prompt and skill blocks stay."},
				{"value": model.WildMonkeyStripModeAllInjected, "label": "Strip all injected sections", "desc": "Keep only the base prompt and the trailing skill block."},
				{"value": model.WildMonkeyStripModeNone, "label": "Strip nothing", "desc": "Pass the system field through unchanged."},
			},
		},
	})
}

// PostWildMonkeySpace 校验账号密码并进入野生猴子空间。
//
// spec 341 修订：空间身份就是站点账号本身，不再有独立的「空间密码」。
// 这里让用户再输一次**站点账号密码**作为二次确认 —— 防止别人拿着已登录的
// PostWildMonkeySpace 进入野生猴子空间。
//
// spec 343 修订：空间**不再有任何独立密码** —— 站内登录态本身就是凭证。
// 用户登录后直接就能看到自己的渠道、完整调用密钥和连接信息，不用再输
// 第二份密码、也不用再点一次「解锁」。
//
// 保留这个接口是为了让前端可以幂等地确保空间行存在（空间是渠道的外键）。
func PostWildMonkeySpace(c *gin.Context) {
	userId := c.GetInt("id")
	space, created, err := model.GetOrCreateWildMonkeySpace(userId)
	if err != nil {
		common.ApiErrorMsg(c, err.Error())
		return
	}
	c.JSON(http.StatusOK, gin.H{
		"success": true,
		"data": gin.H{
			"id":      space.Id,
			"created": created,
		},
	})
}

// PostWildMonkeyChannel 新建渠道。
func PostWildMonkeyChannel(c *gin.Context) {
	userId := c.GetInt("id")
	// 空间是渠道的外键，幂等地确保存在即可（spec 343：登录即用，没有独立的
	// "创建空间"步骤）。
	space, _, err := model.GetOrCreateWildMonkeySpace(userId)
	if err != nil {
		common.ApiError(c, err)
		return
	}
	var req struct {
		Name                 string `json:"name"`
		Upstream             string `json:"upstream"`
		UpstreamKey          string `json:"upstream_key"`
		StripMode            string `json:"strip_mode"`
		InjectPrompt         string `json:"inject_prompt"`
		InjectMode           string `json:"inject_mode"`
		PresetId             int    `json:"preset_id"`
		DebugCapture         bool   `json:"debug_capture"`
		AllowPrivateUpstream bool   `json:"allow_private_upstream"`
	}
	if err := common.DecodeJson(c.Request.Body, &req); err != nil {
		common.ApiErrorMsg(c, "无效的参数")
		return
	}
	name := strings.TrimSpace(req.Name)
	if name == "" {
		name = "未命名渠道"
	}
	ch, err := model.CreateWildMonkeyChannel(
		userId, space.Id, name, req.Upstream, req.UpstreamKey,
		req.StripMode, req.AllowPrivateUpstream,
		req.InjectPrompt, req.InjectMode,
	)
	if err != nil {
		common.ApiErrorMsg(c, err.Error())
		return
	}
	// 第二批的两个新字段走一次更新落库，避免改动 CreateWildMonkeyChannel
	// 的签名（那会牵动其它调用点）。值都是默认值时跳过，省一次写。
	if req.PresetId > 0 || req.DebugCapture {
		updates := map[string]any{}
		if req.PresetId > 0 {
			updates["preset_id"] = req.PresetId
		}
		if req.DebugCapture {
			updates["debug_capture"] = true
		}
		if updated, err := model.UpdateWildMonkeyChannel(userId, ch.Id, updates); err == nil {
			ch = updated
		}
	}
	// 创建时一次性返回**完整**调用密钥（用户要复制给客户端）。
	// 之后列表里只给前缀 —— 完整密钥虽然加密存着，但没必要每次都解出来回传。
	accessKey, err := model.DecryptWildMonkeyAccessKey(ch)
	if err != nil {
		common.ApiErrorMsg(c, "生成调用密钥失败")
		return
	}
	c.JSON(http.StatusOK, gin.H{
		"success": true,
		"data": gin.H{
			"channel":    wildMonkeyChannelView(ch),
			"access_key": accessKey,
		},
	})
}

// PutWildMonkeyChannel 更新渠道。
func PutWildMonkeyChannel(c *gin.Context) {
	userId := c.GetInt("id")
	channelId, err := strconv.Atoi(c.Param("id"))
	if err != nil || channelId <= 0 {
		common.ApiErrorMsg(c, "无效的渠道 ID")
		return
	}
	var req map[string]any
	if err := common.DecodeJson(c.Request.Body, &req); err != nil {
		common.ApiErrorMsg(c, "无效的参数")
		return
	}
	ch, err := model.UpdateWildMonkeyChannel(userId, channelId, req)
	if err != nil {
		common.ApiErrorMsg(c, err.Error())
		return
	}
	c.JSON(http.StatusOK, gin.H{
		"success": true,
		"data":    gin.H{"channel": wildMonkeyChannelView(ch)},
	})
}

// DeleteWildMonkeyChannel 删除渠道。
func DeleteWildMonkeyChannel(c *gin.Context) {
	userId := c.GetInt("id")
	channelId, err := strconv.Atoi(c.Param("id"))
	if err != nil || channelId <= 0 {
		common.ApiErrorMsg(c, "无效的渠道 ID")
		return
	}
	if err := model.DeleteWildMonkeyChannel(userId, channelId); err != nil {
		common.ApiErrorMsg(c, err.Error())
		return
	}
	common.ApiSuccess(c, nil)
}

// PostWildMonkeyChannelKey 重置渠道的调用密钥。
func PostWildMonkeyChannelKey(c *gin.Context) {
	userId := c.GetInt("id")
	channelId, err := strconv.Atoi(c.Param("id"))
	if err != nil || channelId <= 0 {
		common.ApiErrorMsg(c, "无效的渠道 ID")
		return
	}
	accessKey, err := model.RotateWildMonkeyAccessKey(userId, channelId)
	if err != nil {
		common.ApiErrorMsg(c, err.Error())
		return
	}
	c.JSON(http.StatusOK, gin.H{
		"success": true,
		"data":    gin.H{"access_key": accessKey},
	})
}

// GetWildMonkeyUsage 查询用户用量明细（分页 + 状态筛选）。
//
// 参数：
//   page      页码，从 1 开始，默认 1
//   page_size 每页条数，默认 20，上限 100
//   limit     旧参数，仅在没有 page_size 时作为每页条数生效（兼容老前端）
//   status    空 = 全部；success / failed / upstream_error / rejected 精确匹配；
//             not_success（别名 abnormal）= 只看失败
//
// 回包同时带 total / page / page_size，前端据此渲染分页器。
func GetWildMonkeyUsage(c *gin.Context) {
	userId := c.GetInt("id")

	pageSize, _ := strconv.Atoi(c.DefaultQuery("page_size", ""))
	if pageSize <= 0 {
		pageSize, _ = strconv.Atoi(c.DefaultQuery("limit", "20"))
	}
	page, _ := strconv.Atoi(c.DefaultQuery("page", "1"))

	result, err := model.ListWildMonkeyUsagePage(userId, model.WildMonkeyUsageQuery{
		Page:     page,
		PageSize: pageSize,
		Status:   c.DefaultQuery("status", ""),
	})
	if err != nil {
		common.ApiError(c, err)
		return
	}
	summary, err := model.WildMonkeyUserSummary(userId)
	if err != nil {
		common.ApiError(c, err)
		return
	}
	c.JSON(http.StatusOK, gin.H{
		"success": true,
		"data": gin.H{
			"items":     result.Items,
			"summary":   summary,
			"total":     result.Total,
			"page":      result.Page,
			"page_size": result.PageSize,
		},
	})
}

// GetWildMonkeyConnection 供用户复制连接信息：base_url + 完整调用密钥 + 接入示例。
//
// 密钥是加密存着的，这里解密回读 —— 只返回给空间所有者本人。
//
// 站内登录态就是凭证（spec 343）：不再需要额外的「空间密码」二次校验。
func GetWildMonkeyConnection(c *gin.Context) {
	userId := c.GetInt("id")
	// 空间是渠道的外键，这里直接幂等地确保它存在 —— 用户登录进来就该
	// 能看到自己的连接信息，不需要先做别的事（spec 343）。
	if _, _, err := model.GetOrCreateWildMonkeySpace(userId); err != nil {
		common.ApiError(c, err)
		return
	}
	channels, err := model.ListWildMonkeyChannels(userId)
	if err != nil {
		common.ApiError(c, err)
		return
	}
	baseURL := wildMonkeyBaseURL(c)
	items := make([]gin.H, 0, len(channels))
	for i := range channels {
		ch := &channels[i]
		accessKey, err := model.DecryptWildMonkeyAccessKey(ch)
		if err != nil {
			common.ApiError(c, err)
			return
		}
		items = append(items, gin.H{
			"id":         ch.Id,
			"name":       ch.Name,
			"base_url":   baseURL,
			"access_key": accessKey,
			"upstream":   ch.Upstream,
			"strip_mode": ch.StripMode,
			"curl":       wildMonkeyCurlExample(baseURL, accessKey),
		})
	}
	c.JSON(http.StatusOK, gin.H{
		"success": true,
		"data": gin.H{
			"base_url": baseURL,
			"channels": items,
		},
	})
}

// wildMonkeyCurlExample 生成一段可直接复制的 cURL 接入示例。
func wildMonkeyCurlExample(baseURL, accessKey string) string {
	return fmt.Sprintf(
		"curl %s/chat/completions \\\n"+
			"  -H \"Authorization: Bearer %s\" \\\n"+
			"  -H \"Content-Type: application/json\" \\\n"+
			"  -d '{\"model\":\"your-model\",\"messages\":[{\"role\":\"user\",\"content\":\"hello\"}]}'",
		baseURL, accessKey,
	)
}

// wildMonkeyBaseURL 返回野生猴子的对外 base_url（就是本站地址 + /v1）。
//
// spec 343：野生猴子挂到主站 /v1 路径下 —— 这样用户拿到的 base_url 就是
// 标准 OpenAI 客户端该填的地址，客户端用相对路径请求 /models、
// /chat/completions、/usage… 全部落在正确位置，不需要为野生猴子特殊配置。
//
// 鉴权上两者仍然隔离：带 wm- 前缀的 key 走野生猴子，其余走主站令牌。
func wildMonkeyBaseURL(c *gin.Context) string {
	host := c.Request.Host
	if host == "" {
		host = "localhost"
	}
	scheme := "http"
	if c.Request.TLS != nil || strings.EqualFold(c.GetHeader("X-Forwarded-Proto"), "https") {
		scheme = "https"
	}
	return scheme + "://" + host + "/v1"
}

// AdminListWildMonkeyChannels 管理端查看全部用户的野生猴子渠道（只读）。
func AdminListWildMonkeyChannels(c *gin.Context) {
	page, _ := strconv.Atoi(c.DefaultQuery("page", "1"))
	pageSize, _ := strconv.Atoi(c.DefaultQuery("page_size", "50"))
	if page < 1 {
		page = 1
	}
	if pageSize < 1 || pageSize > 200 {
		pageSize = 50
	}
	var list []model.WildMonkeyChannel
	var total int64
	db := model.DB.Model(&model.WildMonkeyChannel{})
	if uid, err := strconv.Atoi(c.Query("user_id")); err == nil && uid > 0 {
		db = db.Where("user_id = ?", uid)
	}
	if err := db.Count(&total).Error; err != nil {
		common.ApiError(c, err)
		return
	}
	if err := db.Order("id desc").Offset((page - 1) * pageSize).Limit(pageSize).
		Find(&list).Error; err != nil {
		common.ApiError(c, err)
		return
	}
	views := make([]gin.H, 0, len(list))
	for _, ch := range list {
		views = append(views, gin.H{
			"id":            ch.Id,
			"user_id":       ch.UserId,
			"name":          ch.Name,
			"upstream":      ch.Upstream,
			"key_hint":      ch.UpstreamKeyHint,
			"access_key":    ch.AccessKeyPrefix,
			"strip_mode":    ch.StripMode,
			"inject_prompt": ch.InjectPrompt,
			"inject_mode":   ch.InjectMode,
			"enabled":       ch.Enabled,
			"requests":      ch.Requests,
			"traffic_in":    ch.TrafficIn,
			"traffic_out":   ch.TrafficOut,
			"quota_used":    ch.QuotaConsumed,
			"last_used_at":  ch.LastUsedAt,
			"created_at":    ch.CreatedAt,
		})
	}
	c.JSON(http.StatusOK, gin.H{
		"success": true,
		"data": gin.H{
			"items": views,
			"total": total,
			"pricing": gin.H{
				"price_per_gb": model.WildMonkeyPricePerGB,
				"price_text":   service.WildMonkeyPricePerGBText(),
			},
		},
	})
}
