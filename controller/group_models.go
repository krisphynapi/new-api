package controller

import (
	"net/http"
	"sort"
	"strings"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/model"

	"github.com/gin-gonic/gin"
)

type groupModelItem struct {
	Model        string   `json:"model"`
	Vendor       string   `json:"vendor"`
	Endpoints    []string `json:"endpoints"`
	Capabilities []string `json:"capabilities"`
}

type groupModelGroup struct {
	Group  string           `json:"group"`
	Models []groupModelItem `json:"models"`
}

// ListGroupModels 返回每个分组下实际启用的模型及其能力标签。
// 能力来源：模型声明的 endpoints（渠道真实路由能力）+ 模型名特征，
// 供管理端一眼看清「某分组里有什么模型、每个模型能做什么」。
func ListGroupModels(c *gin.Context) {
	only := strings.TrimSpace(c.Query("group"))

	type abilityRow struct {
		Group string `gorm:"column:group"`
		Model string `gorm:"column:model"`
	}
	var abilities []abilityRow
	q := model.DB.Table("abilities").Select(`"group" AS "group", model`).
		Where("enabled = ?", true)
	if only != "" {
		q = q.Where(`"group" = ?`, only)
	}
	if err := q.Group(`"group", model`).Order(`"group", model`).Scan(&abilities).Error; err != nil {
		common.ApiError(c, err)
		return
	}

	var metas []model.Model
	_ = model.DB.Find(&metas).Error
	metaByModel := make(map[string]model.Model, len(metas))
	for _, m := range metas {
		if m.DeletedAt.Valid {
			continue
		}
		metaByModel[m.ModelName] = m
	}

	var vendors []model.Vendor
	_ = model.DB.Find(&vendors).Error
	vendorName := make(map[int]string, len(vendors))
	for _, v := range vendors {
		vendorName[v.Id] = v.Name
	}

	byGroup := make(map[string][]groupModelItem)
	for _, a := range abilities {
		meta := metaByModel[a.Model]
		item := groupModelItem{
			Model:        a.Model,
			Vendor:       vendorName[meta.VendorID],
			Endpoints:    parseModelEndpoints(meta.Endpoints),
			Capabilities: modelCapabilities(a.Model, meta.Endpoints),
		}
		byGroup[a.Group] = append(byGroup[a.Group], item)
	}

	groups := make([]string, 0, len(byGroup))
	for g := range byGroup {
		groups = append(groups, g)
	}
	sort.Strings(groups)

	out := make([]groupModelGroup, 0, len(groups))
	for _, g := range groups {
		models := byGroup[g]
		sort.Slice(models, func(i, j int) bool { return models[i].Model < models[j].Model })
		out = append(out, groupModelGroup{Group: g, Models: models})
	}
	c.JSON(http.StatusOK, gin.H{"success": true, "message": "", "data": gin.H{"groups": out}})
}

func parseModelEndpoints(raw string) []string {
	raw = strings.TrimSpace(raw)
	if raw == "" {
		return []string{}
	}
	var arr []string
	if err := common.UnmarshalJsonStr(raw, &arr); err == nil {
		return arr
	}
	var obj map[string]any
	if err := common.UnmarshalJsonStr(raw, &obj); err == nil {
		keys := make([]string, 0, len(obj))
		for k := range obj {
			keys = append(keys, k)
		}
		sort.Strings(keys)
		return keys
	}
	return []string{}
}

// modelCapabilities 依据 endpoints 与模型名推导能力标签（去重、稳定顺序）。
func modelCapabilities(name, endpointsRaw string) []string {
	set := map[string]struct{}{}
	add := func(c string) { set[c] = struct{}{} }
	lower := strings.ToLower(name)

	for _, ep := range parseModelEndpoints(endpointsRaw) {
		switch strings.ToLower(ep) {
		case "openai", "anthropic", "gemini", "openai-response", "openai-response-compact":
			add("chat")
		case "image-generation":
			add("image")
		case "embeddings":
			add("embedding")
		case "jina-rerank":
			add("rerank")
		case "openai-video":
			add("video")
		}
	}

	switch {
	case strings.Contains(lower, "tts"), strings.Contains(lower, "audio"),
		strings.Contains(lower, "speech"), strings.Contains(lower, "voice"):
		add("speech")
	}
	if strings.Contains(lower, "image") || strings.Contains(lower, "seedream") ||
		strings.Contains(lower, "flux") || strings.Contains(lower, "dall-e") ||
		strings.Contains(lower, "imagen") || strings.Contains(lower, "midjourney") ||
		strings.Contains(lower, "mj_") {
		add("image")
	}
	if strings.Contains(lower, "embedding") || strings.Contains(lower, "bge") ||
		strings.Contains(lower, "embed") {
		add("embedding")
	}
	if strings.Contains(lower, "rerank") {
		add("rerank")
	}
	if strings.Contains(lower, "video") || strings.Contains(lower, "veo") ||
		strings.Contains(lower, "sora") || strings.Contains(lower, "seedance") ||
		strings.Contains(lower, "kling") || strings.Contains(lower, "vidu") {
		add("video")
	}
	if strings.Contains(lower, "vl") || strings.Contains(lower, "vision") ||
		strings.Contains(lower, "multimodal") || strings.Contains(lower, "omni") {
		add("vision")
	}
	if strings.Contains(lower, "thinking") || strings.Contains(lower, "reasoning") ||
		strings.Contains(lower, "-r1") || strings.HasPrefix(lower, "o1") ||
		strings.HasPrefix(lower, "o3") || strings.HasPrefix(lower, "o4") ||
		strings.Contains(lower, "gpt-5") || strings.Contains(lower, "grok-4") ||
		strings.Contains(lower, "glm-5") || strings.Contains(lower, "kimi-k3") ||
		strings.Contains(lower, "deepseek-v4") {
		add("reasoning")
	}
	if _, ok := set["chat"]; !ok {
		// 没有声明端点且不像任何专用模型时，按对话模型处理。
		if len(set) == 0 {
			add("chat")
		}
	}

	order := []string{"chat", "vision", "reasoning", "image", "embedding", "rerank", "speech", "video"}
	out := make([]string, 0, len(set))
	for _, k := range order {
		if _, ok := set[k]; ok {
			out = append(out, k)
		}
	}
	return out
}
