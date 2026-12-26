package model

import (
	"fmt"
	"sort"
	"strings"

	"github.com/QuantumNous/new-api/common"
	"gorm.io/gorm"
)

const (
	PelicanDefaultIntervalMinutes = 60
	PelicanDefaultMaxTokens       = 8192
	PelicanDefaultEffort          = "default"
	PelicanGroupPreviewLimit      = 24
)

// PelicanPrompt 是自行车测试的提示词池。每个作品都会保存生成当时的提示词快照，
// 因此管理员后续修改或删除提示词不会影响已经展示出来的作品。
type PelicanPrompt struct {
	Id         int64  `json:"id" gorm:"primaryKey"`
	Title      string `json:"title" gorm:"type:varchar(120)"`
	Prompt     string `json:"prompt" gorm:"type:text"`
	Enabled    bool   `json:"enabled" gorm:"index"`
	Sort       int    `json:"sort" gorm:"index"`
	LastUsedAt int64  `json:"last_used_at"`
	CreatedAt  int64  `json:"created_at"`
	UpdatedAt  int64  `json:"updated_at"`
}

func (PelicanPrompt) TableName() string {
	return "pelican_prompts"
}

// PelicanDrawing 既是一次生成任务，也是画廊里的一张作品。
// 公开接口只返回 done 的记录，列表接口不返回 SVG 正文。
type PelicanDrawing struct {
	Id           int64  `json:"id" gorm:"primaryKey"`
	Group        string `json:"group" gorm:"type:varchar(64);index:idx_pelican_group_created,priority:1"`
	Model        string `json:"model" gorm:"type:varchar(128);index"`
	ModelDisplay string `json:"model_display" gorm:"type:varchar(128)"`
	PromptId     int64  `json:"prompt_id" gorm:"index"`
	PromptTitle  string `json:"prompt_title" gorm:"type:varchar(120)"`
	Prompt       string `json:"prompt" gorm:"type:text"`
	Effort       string `json:"effort" gorm:"type:varchar(16)"`
	MaxTokens    int    `json:"max_tokens"`
	DurationMs   int64  `json:"duration_ms"`
	SVG          string `json:"-" gorm:"type:text"`
	Status       string `json:"status" gorm:"type:varchar(16);index"` // queued / running / done / failed
	Error        string `json:"error,omitempty" gorm:"type:text"`
	Trigger      string `json:"trigger" gorm:"type:varchar(16)"` // schedule / manual / retry
	CreatedAt    int64  `json:"created_at" gorm:"index:idx_pelican_group_created,priority:2"`
	StartedAt    int64  `json:"started_at"`
	FinishedAt   int64  `json:"finished_at"`
}

func (PelicanDrawing) TableName() string {
	return "pelican_drawings"
}

type PelicanTarget struct {
	Group        string `json:"group"`
	Model        string `json:"model"`
	ModelDisplay string `json:"model_display,omitempty"`
}

type PelicanSetting struct {
	Id              int    `json:"-" gorm:"primaryKey"`
	Enabled         bool   `json:"enabled"`
	IntervalMinutes int    `json:"interval_minutes"`
	MaxTokens       int    `json:"max_tokens"`
	Effort          string `json:"effort" gorm:"type:varchar(16)"`
	Targets         string `json:"-" gorm:"type:text"`
	UpdatedAt       int64  `json:"updated_at"`
}

func (PelicanSetting) TableName() string {
	return "pelican_settings"
}

type PelicanSettingsPayload struct {
	Enabled         bool            `json:"enabled"`
	IntervalMinutes int             `json:"interval_minutes"`
	MaxTokens       int             `json:"max_tokens"`
	Effort          string          `json:"effort"`
	Targets         []PelicanTarget `json:"targets"`
}

type PelicanGroupSummary struct {
	Group     string           `json:"group"`
	Total     int64            `json:"total"`
	UpdatedAt int64            `json:"updated_at"`
	Drawings  []PelicanDrawing `json:"drawings"`
}

type PelicanDrawingPage struct {
	Drawings []PelicanDrawing `json:"drawings"`
	Total    int64            `json:"total"`
	HasMore  bool             `json:"has_more"`
}

var defaultPelicanPrompts = []PelicanPrompt{
	{Title: "基础侧面", Prompt: "请手绘一张 1200×900 的「鹈鹕骑自行车」SVG：一只鹈鹕稳稳骑着自行车，结构完整、比例合理，背景简洁。只输出完整 SVG 代码（以 <svg 开头、</svg> 结尾），不要解释或 Markdown 代码块。"},
	{Title: "戴头盔", Prompt: "画一只戴着自行车头盔的鹈鹕在公路上骑行，侧面视角，车架、车轮和踏板清晰可见。输出 1200×900 的完整 SVG 代码，不要解释或 Markdown 代码块。"},
	{Title: "扁平插画", Prompt: "创作一幅扁平插画风格的鹈鹕骑自行车 SVG，暖色背景，画面带一点速度感，构图完整。画布 1200×900，只输出完整 SVG 代码。"},
	{Title: "小桥场景", Prompt: "请画一只鹈鹕骑着自行车穿过小桥的 SVG 场景，远近层次分明，水面和桥有简单细节。画布 1200×900，只输出完整 SVG 代码，不要额外说明。"},
	{Title: "极简线条", Prompt: "用极简黑白线条画一只鹈鹕骑自行车，白色背景，线条干净利落。输出 1200×900 的 SVG，只返回完整 SVG 代码。"},
	{Title: "邮差鹈鹕", Prompt: "画一只背着邮包的鹈鹕骑自行车送信，远处有城市剪影，画面有故事感。画布 1200×900，只输出完整 SVG 代码。"},
	{Title: "复古海报", Prompt: "请绘制一张复古海报风格的鹈鹕骑自行车 SVG，带装饰性边框和简短标语，配色有年代感。画布 1200×900，只输出完整 SVG 代码。"},
	{Title: "夕阳剪影", Prompt: "画一只在夕阳下骑自行车的鹈鹕，橙紫色天空，剪影与细节结合，氛围温暖。输出 1200×900 的完整 SVG，只输出 SVG 代码。"},
	{Title: "双人自行车", Prompt: "请手绘一只鹈鹕骑双人自行车、后座坐着一只小鹈鹕的幽默 SVG，结构清晰。画布 1200×900，只输出完整 SVG 代码。"},
	{Title: "雨中骑行", Prompt: "画一只在雨中骑自行车的鹈鹕，雨伞固定在车把上，地面有水洼和雨滴。画布 1200×900，只输出完整 SVG 代码，不要解释。"},
	{Title: "儿童绘本", Prompt: "创作一张儿童绘本风格的鹈鹕骑自行车 SVG，明亮色彩、圆润造型、背景简洁。画布 1200×900，只输出完整 SVG 代码。"},
	{Title: "山路骑行", Prompt: "请画一只鹈鹕骑着自行车上坡，背景是山峦和云朵，构图开阔自然。输出 1200×900 的完整 SVG，只返回 SVG 代码。"},
}

func EnsurePelicanSeedPrompts() error {
	var count int64
	if err := DB.Model(&PelicanPrompt{}).Count(&count).Error; err != nil {
		return err
	}
	if count > 0 {
		return nil
	}
	now := common.GetTimestamp()
	for index := range defaultPelicanPrompts {
		item := defaultPelicanPrompts[index]
		item.Enabled = true
		item.Sort = index + 1
		item.CreatedAt = now
		item.UpdatedAt = now
		if err := DB.Create(&item).Error; err != nil {
			return err
		}
	}
	return nil
}

func ListPelicanPrompts() ([]PelicanPrompt, error) {
	var rows []PelicanPrompt
	err := DB.Order("sort ASC, id ASC").Find(&rows).Error
	return rows, err
}

func GetPelicanPrompt(id int64) (*PelicanPrompt, error) {
	var row PelicanPrompt
	if err := DB.First(&row, id).Error; err != nil {
		return nil, err
	}
	return &row, nil
}

func CreatePelicanPrompt(row *PelicanPrompt) error {
	now := common.GetTimestamp()
	row.CreatedAt = now
	row.UpdatedAt = now
	return DB.Create(row).Error
}

func UpdatePelicanPromptFields(id int64, fields map[string]any) error {
	fields["updated_at"] = common.GetTimestamp()
	return DB.Model(&PelicanPrompt{}).Where("id = ?", id).Updates(fields).Error
}

func DeletePelicanPrompt(id int64) (int64, error) {
	result := DB.Where("id = ?", id).Delete(&PelicanPrompt{})
	return result.RowsAffected, result.Error
}

// PickPelicanPrompt 选下一条要用的提示词：优先最久未被使用的启用提示词。
func PickPelicanPrompt(preferredID int64) (*PelicanPrompt, error) {
	if preferredID > 0 {
		row, err := GetPelicanPrompt(preferredID)
		if err != nil {
			return nil, err
		}
		return row, nil
	}
	var row PelicanPrompt
	err := DB.Where("enabled = ?", true).Order("last_used_at ASC, sort ASC, id ASC").First(&row).Error
	if err != nil {
		if err == gorm.ErrRecordNotFound {
			return nil, fmt.Errorf("no enabled prompts")
		}
		return nil, err
	}
	return &row, nil
}

func TouchPelicanPrompt(id int64) error {
	return DB.Model(&PelicanPrompt{}).Where("id = ?", id).
		UpdateColumn("last_used_at", common.GetTimestamp()).Error
}

func GetPelicanSettings() (PelicanSettingsPayload, error) {
	settings := PelicanSettingsPayload{
		IntervalMinutes: PelicanDefaultIntervalMinutes,
		MaxTokens:       PelicanDefaultMaxTokens,
		Effort:          PelicanDefaultEffort,
		Targets:         []PelicanTarget{},
	}
	var row PelicanSetting
	err := DB.First(&row, 1).Error
	if err != nil {
		if err == gorm.ErrRecordNotFound {
			return settings, nil
		}
		return settings, err
	}
	settings.Enabled = row.Enabled
	if row.IntervalMinutes > 0 {
		settings.IntervalMinutes = row.IntervalMinutes
	}
	if row.MaxTokens > 0 {
		settings.MaxTokens = row.MaxTokens
	}
	if strings.TrimSpace(row.Effort) != "" {
		settings.Effort = row.Effort
	}
	if strings.TrimSpace(row.Targets) != "" {
		_ = common.Unmarshal([]byte(row.Targets), &settings.Targets)
	}
	if settings.Targets == nil {
		settings.Targets = []PelicanTarget{}
	}
	return settings, nil
}

func SavePelicanSettings(payload PelicanSettingsPayload) error {
	raw, err := common.Marshal(payload.Targets)
	if err != nil {
		return err
	}
	row := PelicanSetting{
		Id:              1,
		Enabled:         payload.Enabled,
		IntervalMinutes: payload.IntervalMinutes,
		MaxTokens:       payload.MaxTokens,
		Effort:          payload.Effort,
		Targets:         string(raw),
		UpdatedAt:       common.GetTimestamp(),
	}
	// 固定主键 1 的单行配置：先查后写，避免不同数据库的 upsert 语法差异。
	var count int64
	if err := DB.Model(&PelicanSetting{}).Where("id = ?", 1).Count(&count).Error; err != nil {
		return err
	}
	if count == 0 {
		return DB.Create(&row).Error
	}
	// 用 map 更新，确保 enabled=false、空 targets 等零值也会写入数据库。
	return DB.Model(&PelicanSetting{}).Where("id = ?", 1).Updates(map[string]any{
		"enabled":          payload.Enabled,
		"interval_minutes": payload.IntervalMinutes,
		"max_tokens":       payload.MaxTokens,
		"effort":           payload.Effort,
		"targets":          string(raw),
		"updated_at":       common.GetTimestamp(),
	}).Error
}

func CreatePelicanDrawing(row *PelicanDrawing) error {
	return DB.Create(row).Error
}

func GetPelicanDrawing(id int64) (*PelicanDrawing, error) {
	var row PelicanDrawing
	if err := DB.First(&row, id).Error; err != nil {
		return nil, err
	}
	return &row, nil
}

func UpdatePelicanDrawingFields(id int64, fields map[string]any) error {
	return DB.Model(&PelicanDrawing{}).Where("id = ?", id).Updates(fields).Error
}

func HasActivePelicanDrawing(group, modelName string) (bool, error) {
	var count int64
	err := DB.Model(&PelicanDrawing{}).
		Where(commonGroupCol+" = ? AND model = ? AND status IN ?", group, modelName, []string{"queued", "running"}).
		Count(&count).Error
	return count > 0, err
}

func LastPelicanDrawingAt(group, modelName string) (int64, error) {
	var row PelicanDrawing
	err := DB.Select("created_at").
		Where(commonGroupCol+" = ? AND model = ?", group, modelName).
		Order("created_at DESC, id DESC").First(&row).Error
	if err != nil {
		if err == gorm.ErrRecordNotFound {
			return 0, nil
		}
		return 0, err
	}
	return row.CreatedAt, nil
}

func RecoverInterruptedPelicanDrawings() error {
	return DB.Model(&PelicanDrawing{}).
		Where("status = ?", "running").
		Updates(map[string]any{
			"status":      "failed",
			"error":       "服务重启，任务已中断",
			"finished_at": common.GetTimestamp(),
		}).Error
}

func pelicanDrawingMetaQuery() *gorm.DB {
	return DB.Model(&PelicanDrawing{}).Select([]string{
		"id", commonGroupCol, "model", "model_display", "prompt_id", "prompt_title",
		"prompt", "effort", "max_tokens", "duration_ms", "status", "error", "trigger",
		"created_at", "started_at", "finished_at",
	})
}

func ListPelicanGroups(limitPerGroup int) ([]PelicanGroupSummary, error) {
	if limitPerGroup <= 0 || limitPerGroup > 100 {
		limitPerGroup = PelicanGroupPreviewLimit
	}
	var groups []string
	if err := DB.Model(&PelicanDrawing{}).
		Where("status = ?", "done").
		Distinct(commonGroupCol).
		Pluck(commonGroupCol, &groups).Error; err != nil {
		return nil, err
	}
	sort.Strings(groups)
	result := make([]PelicanGroupSummary, 0, len(groups))
	for _, group := range groups {
		base := DB.Model(&PelicanDrawing{}).Where(commonGroupCol+" = ? AND status = ?", group, "done")
		var total int64
		if err := base.Count(&total).Error; err != nil {
			return nil, err
		}
		if total == 0 {
			continue
		}
		var drawings []PelicanDrawing
		if err := pelicanDrawingMetaQuery().
			Where(commonGroupCol+" = ? AND status = ?", group, "done").
			Order("created_at DESC, id DESC").Limit(limitPerGroup).Find(&drawings).Error; err != nil {
			return nil, err
		}
		var updatedAt int64
		if len(drawings) > 0 {
			updatedAt = drawings[0].CreatedAt
		}
		result = append(result, PelicanGroupSummary{
			Group: group, Total: total, UpdatedAt: updatedAt, Drawings: drawings,
		})
	}
	return result, nil
}

func ListPelicanDrawings(group string, limit, offset int) (PelicanDrawingPage, error) {
	if limit <= 0 || limit > 100 {
		limit = PelicanGroupPreviewLimit
	}
	if offset < 0 {
		offset = 0
	}
	query := DB.Model(&PelicanDrawing{}).Where("status = ?", "done")
	if group != "" {
		query = query.Where(commonGroupCol+" = ?", group)
	}
	var total int64
	if err := query.Count(&total).Error; err != nil {
		return PelicanDrawingPage{}, err
	}
	rowsQuery := pelicanDrawingMetaQuery().Where("status = ?", "done")
	if group != "" {
		rowsQuery = rowsQuery.Where(commonGroupCol+" = ?", group)
	}
	var drawings []PelicanDrawing
	if err := rowsQuery.Order("created_at DESC, id DESC").Limit(limit).Offset(offset).Find(&drawings).Error; err != nil {
		return PelicanDrawingPage{}, err
	}
	return PelicanDrawingPage{
		Drawings: drawings,
		Total:    total,
		HasMore:  int64(offset+len(drawings)) < total,
	}, nil
}

func ListPelicanAdminDrawings(limit int) ([]PelicanDrawing, error) {
	if limit <= 0 || limit > 200 {
		limit = 50
	}
	var rows []PelicanDrawing
	err := pelicanDrawingMetaQuery().Order("created_at DESC, id DESC").Limit(limit).Find(&rows).Error
	if err != nil {
		return nil, err
	}
	return rows, nil
}

func DeletePelicanDrawing(id int64) (int64, error) {
	result := DB.Where("id = ?", id).Delete(&PelicanDrawing{})
	return result.RowsAffected, result.Error
}
