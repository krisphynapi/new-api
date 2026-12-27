package model

import (
	"fmt"
	rand "math/rand/v2"
	"sort"
	"strings"
	"time"

	"github.com/QuantumNous/new-api/common"
	"gorm.io/gorm"
)

const (
	PelicanDefaultIntervalMinutes = 60
	PelicanDefaultMaxTokens       = 0
	PelicanDefaultEffort          = "default"
	PelicanGroupPreviewLimit      = 24
)

// 作品审核状态：定时任务成功即自动公开；手动测试先进入待审核；
// 上传的作品视为管理员已确认；被移出画廊的作品标记为 rejected。
const (
	PelicanReviewPending  = "pending"
	PelicanReviewApproved = "approved"
	PelicanReviewRejected = "rejected"
	PelicanReviewAuto     = "auto"
)

func IsPelicanReviewPublic(status string) bool {
	return status == PelicanReviewApproved || status == PelicanReviewAuto
}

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

const (
	PelicanPoolCategorySubject = "subject"
	PelicanPoolCategoryStyle   = "style"
	PelicanPoolCategoryScene   = "scene"
)

// PelicanPoolItem 是提示词随机池中的单个元素：角色/动物、视觉风格或场景。
// 每次生成时从三个池子各自抽取一项，随机组合成一条全新提示词。
type PelicanPoolItem struct {
	Id         int64  `json:"id" gorm:"primaryKey"`
	Category   string `json:"category" gorm:"type:varchar(16);index"`
	Name       string `json:"name" gorm:"type:varchar(80)"`
	Hint       string `json:"hint" gorm:"type:varchar(255)"`
	Unit       string `json:"unit" gorm:"type:varchar(16)"`
	Enabled    bool   `json:"enabled" gorm:"index"`
	Sort       int    `json:"sort" gorm:"index"`
	IsBuiltin  bool   `json:"is_builtin"`
	LastUsedAt int64  `json:"last_used_at"`
	CreatedAt  int64  `json:"created_at"`
	UpdatedAt  int64  `json:"updated_at"`
}

func (PelicanPoolItem) TableName() string {
	return "pelican_pool_items"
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
	Progress     string `json:"progress,omitempty" gorm:"type:text"`
	Trigger      string `json:"trigger" gorm:"type:varchar(16)"` // schedule / manual / upload
	ReviewStatus string `json:"review_status" gorm:"type:varchar(16);not null;default:approved;index"`
	ReviewedAt   int64  `json:"reviewed_at"`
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

type pelicanPromptSubject struct {
	Name string
	Unit string
}

type pelicanPromptStyle struct {
	Name string
	Hint string
}

type pelicanPromptScene struct {
	Name string
	Hint string
}

var pelicanPromptSubjects = []pelicanPromptSubject{
	{Name: "鹈鹕", Unit: "一只"},
	{Name: "鳄鱼", Unit: "一只"},
	{Name: "柯基", Unit: "一只"},
	{Name: "章鱼", Unit: "一只"},
	{Name: "熊猫", Unit: "一只"},
	{Name: "狐狸", Unit: "一只"},
	{Name: "企鹅", Unit: "一只"},
	{Name: "小恐龙", Unit: "一只"},
	{Name: "青蛙", Unit: "一只"},
	{Name: "水豚", Unit: "一只"},
	{Name: "刺猬", Unit: "一只"},
	{Name: "浣熊", Unit: "一只"},
	{Name: "羊驼", Unit: "一只"},
	{Name: "鹦鹉", Unit: "一只"},
	{Name: "海龟", Unit: "一只"},
	{Name: "螃蟹", Unit: "一只"},
	{Name: "兔子", Unit: "一只"},
	{Name: "蜗牛", Unit: "一只"},
	{Name: "小骑士", Unit: "一位"},
	{Name: "邮差", Unit: "一位"},
	{Name: "宇航员", Unit: "一位"},
	{Name: "魔法师", Unit: "一位"},
	{Name: "老船长", Unit: "一位"},
	{Name: "牛仔", Unit: "一位"},
}

var pelicanPromptStyles = []pelicanPromptStyle{
	{Name: "极简线条", Hint: "干净利落的黑白线条，留白充足"},
	{Name: "扁平插画", Hint: "明快色块、圆润造型与简洁构图"},
	{Name: "水彩手绘", Hint: "柔和晕染、纸纹质感与自然笔触"},
	{Name: "复古海报", Hint: "复古配色、装饰边框与年代感排版"},
	{Name: "儿童绘本", Hint: "明亮色彩、圆润造型与童趣细节"},
	{Name: "像素艺术", Hint: "清晰像素块、复古游戏机配色"},
	{Name: "油画厚涂", Hint: "浓郁色彩、明显笔触与丰富肌理"},
	{Name: "浮世绘", Hint: "木版画线条、平涂色块与东方构图"},
	{Name: "国风工笔", Hint: "细腻勾勒、淡雅设色与东方意境"},
	{Name: "赛博朋克", Hint: "霓虹光效、冷暖撞色与未来都市感"},
	{Name: "蒸汽波", Hint: "粉紫渐变、几何网格与复古未来感"},
	{Name: "等距 3D", Hint: "等距透视、立体体块与柔和光影"},
	{Name: "黏土质感", Hint: "软萌黏土造型、圆润体积与柔和阴影"},
	{Name: "剪纸拼贴", Hint: "层叠纸张、手工剪影与清晰边缘"},
	{Name: "黑白版画", Hint: "木刻刀痕、高对比黑白与粗粝质感"},
	{Name: "漫画分镜", Hint: "动感线条、网点阴影与漫画分格"},
	{Name: "蜡笔涂鸦", Hint: "粗颗粒蜡笔笔触、童趣涂鸦感"},
	{Name: "低多边形", Hint: "几何三角面、棱角分明的低多边形建模"},
	{Name: "马克笔速写", Hint: "流畅马克笔线条、明快叠色与速写感"},
	{Name: "霓虹灯牌", Hint: "发光霓虹描边、深色背景与高饱和光晕"},
	{Name: "纸雕艺术", Hint: "多层纸雕镂空、景深层次与柔和投影"},
	{Name: "街头涂鸦", Hint: "喷漆质感、粗描边与街头潮流配色"},
	{Name: "极简几何", Hint: "几何形状拼接、克制配色与简洁构图"},
	{Name: "玻璃拟态", Hint: "半透明玻璃质感、柔光折射与通透层次"},
}

var pelicanPromptScenes = []pelicanPromptScene{
	{Name: "城市街道", Hint: "街道与远处建筑剪影"},
	{Name: "海边公路", Hint: "海岸线、海浪与海风"},
	{Name: "小桥流水", Hint: "小桥、水面与岸边植物"},
	{Name: "山间小路", Hint: "层叠山峦、云朵与蜿蜒小路"},
	{Name: "森林小径", Hint: "树木、光束与林间小路"},
	{Name: "雨中骑行", Hint: "雨滴、水洼与湿润路面"},
	{Name: "夕阳公路", Hint: "橙紫天空与温暖逆光"},
	{Name: "夜晚街角", Hint: "路灯、窗光与安静夜色"},
	{Name: "沙漠公路", Hint: "沙丘、仙人掌与开阔天空"},
	{Name: "雪地小镇", Hint: "积雪、屋顶与柔和冬日光线"},
	{Name: "花田小路", Hint: "成片花海与轻快色彩"},
	{Name: "夜市摊位", Hint: "热闹摊位、灯笼与烟火气"},
}

var legacyPelicanPrompts = []PelicanPrompt{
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

func buildDiversifiedPelicanPrompts() []PelicanPrompt {
	subjects := pelicanPromptSubjects
	styles := pelicanPromptStyles
	scenes := pelicanPromptScenes
	result := make([]PelicanPrompt, 0, 72)
	for index := 0; index < 72; index++ {
		subject := subjects[index%len(subjects)]
		style := styles[(index*5+index/24)%len(styles)]
		scene := scenes[(index*7)%len(scenes)]
		title := fmt.Sprintf("%s · %s · %s", subject.Name, style.Name, scene.Name)
		var prompt string
		switch index % 4 {
		case 0:
			prompt = fmt.Sprintf(
				"请创作一张 1200×900 的 SVG 插画：%s%s正在骑自行车，场景是%s。整体采用%s，%s。主体突出、构图完整，自行车结构清晰。只输出完整的 SVG 代码（以 <svg 开头、</svg> 结尾），不要解释，不要使用 Markdown 代码块。",
				subject.Unit, subject.Name, scene.Name, style.Name, style.Hint,
			)
		case 1:
			prompt = fmt.Sprintf(
				"画%s%s骑自行车的原创 SVG：背景是%s，画面风格为%s（%s）。要求 1200×900 画布、造型生动、层次分明、车轮与车架结构准确。只返回完整 SVG 代码，不要额外说明或代码块。",
				subject.Unit, subject.Name, scene.Name, style.Name, style.Hint,
			)
		case 2:
			prompt = fmt.Sprintf(
				"用%s风格表现%s%s骑自行车经过%s的画面：%s。输出 1200×900 的完整 SVG，角色特征鲜明、自行车结构完整、细节丰富。只输出 SVG 代码，不要 Markdown。",
				style.Name, subject.Unit, subject.Name, scene.Name, scene.Hint,
			)
		default:
			prompt = fmt.Sprintf(
				"生成一张 1200×900 的自行车主题 SVG 插画：主角是%s%s，骑行在%s，视觉风格为%s（%s）。要求原创构图、清晰主体、完整车轮/车架/踏板。只输出 <svg> 代码，不要解释。",
				subject.Unit, subject.Name, scene.Name, style.Name, scene.Hint,
			)
		}
		result = append(result, PelicanPrompt{Title: title, Prompt: prompt})
	}
	return result
}

var defaultPelicanPrompts = buildDiversifiedPelicanPrompts()

func isLegacyPelicanPromptSet(rows []PelicanPrompt) bool {
	if len(rows) != len(legacyPelicanPrompts) {
		return false
	}
	legacy := make(map[string]string, len(legacyPelicanPrompts))
	for _, item := range legacyPelicanPrompts {
		legacy[item.Title] = item.Prompt
	}
	for _, row := range rows {
		prompt, ok := legacy[row.Title]
		if !ok || prompt != row.Prompt {
			return false
		}
	}
	return true
}

func insertPelicanPrompts(db *gorm.DB, seeds []PelicanPrompt) error {
	now := common.GetTimestamp()
	for index := range seeds {
		item := seeds[index]
		item.Id = 0
		item.Enabled = true
		item.Sort = index + 1
		item.LastUsedAt = 0
		item.CreatedAt = now
		item.UpdatedAt = now
		if err := db.Create(&item).Error; err != nil {
			return err
		}
	}
	return nil
}

func EnsurePelicanSeedPrompts() error {
	rows, err := ListPelicanPrompts()
	if err != nil {
		return err
	}
	if len(rows) == 0 {
		return insertPelicanPrompts(DB, defaultPelicanPrompts)
	}
	if !isLegacyPelicanPromptSet(rows) {
		return nil
	}
	return DB.Transaction(func(tx *gorm.DB) error {
		ids := make([]int64, 0, len(rows))
		for _, row := range rows {
			ids = append(ids, row.Id)
		}
		if err := tx.Where("id IN ?", ids).Delete(&PelicanPrompt{}).Error; err != nil {
			return err
		}
		return insertPelicanPrompts(tx, defaultPelicanPrompts)
	})
}

var pelicanPoolPromptTemplates = []string{
	"请创作一张 1200×900 的 SVG 插画：%s%s正在骑自行车，场景是%s。整体采用%s。主体突出、构图完整，自行车结构清晰。只输出完整的 SVG 代码（以 <svg 开头、</svg> 结尾），不要解释，不要使用 Markdown 代码块。",
	"画%s%s骑自行车的原创 SVG：背景是%s，画面风格为%s。要求 1200×900 画布、造型生动、层次分明、车轮与车架结构准确。只返回完整 SVG 代码，不要额外说明或代码块。",
	"用%s表现%s%s骑自行车经过%s的画面。输出 1200×900 的完整 SVG，角色特征鲜明、自行车结构完整、细节丰富。只输出 SVG 代码，不要 Markdown。",
	"生成一张 1200×900 的自行车主题 SVG 插画：主角是%s%s正在骑自行车，行经%s，视觉风格为%s。要求原创构图、清晰主体、完整车轮/车架/踏板。只输出 <svg> 代码，不要解释。",
}

func EnsurePelicanSeedPools() error {
	var count int64
	if err := DB.Model(&PelicanPoolItem{}).Count(&count).Error; err != nil {
		return err
	}
	if count > 0 {
		return nil
	}
	now := common.GetTimestamp()
	items := make([]PelicanPoolItem, 0, len(pelicanPromptSubjects)+len(pelicanPromptStyles)+len(pelicanPromptScenes))
	for index, subject := range pelicanPromptSubjects {
		items = append(items, PelicanPoolItem{
			Category: PelicanPoolCategorySubject, Name: subject.Name, Unit: subject.Unit,
			Enabled: true, Sort: index + 1, IsBuiltin: true, CreatedAt: now, UpdatedAt: now,
		})
	}
	for index, style := range pelicanPromptStyles {
		items = append(items, PelicanPoolItem{
			Category: PelicanPoolCategoryStyle, Name: style.Name, Hint: style.Hint,
			Enabled: true, Sort: index + 1, IsBuiltin: true, CreatedAt: now, UpdatedAt: now,
		})
	}
	for index, scene := range pelicanPromptScenes {
		items = append(items, PelicanPoolItem{
			Category: PelicanPoolCategoryScene, Name: scene.Name, Hint: scene.Hint,
			Enabled: true, Sort: index + 1, IsBuiltin: true, CreatedAt: now, UpdatedAt: now,
		})
	}
	return DB.Transaction(func(tx *gorm.DB) error {
		for index := range items {
			item := items[index]
			if err := tx.Create(&item).Error; err != nil {
				return err
			}
		}
		return nil
	})
}

func ListPelicanPoolItems() ([]PelicanPoolItem, error) {
	var rows []PelicanPoolItem
	err := DB.Order("category ASC, sort ASC, id ASC").Find(&rows).Error
	return rows, err
}

func GetPelicanPoolItem(id int64) (*PelicanPoolItem, error) {
	var row PelicanPoolItem
	if err := DB.First(&row, id).Error; err != nil {
		return nil, err
	}
	return &row, nil
}

func CreatePelicanPoolItem(row *PelicanPoolItem) error {
	now := common.GetTimestamp()
	row.CreatedAt = now
	row.UpdatedAt = now
	return DB.Create(row).Error
}

func UpdatePelicanPoolItemFields(id int64, fields map[string]any) error {
	fields["updated_at"] = common.GetTimestamp()
	return DB.Model(&PelicanPoolItem{}).Where("id = ?", id).Updates(fields).Error
}

func DeletePelicanPoolItem(id int64) (int64, error) {
	result := DB.Where("id = ?", id).Delete(&PelicanPoolItem{})
	return result.RowsAffected, result.Error
}

func CountEnabledPelicanPoolItems(category string) (int64, error) {
	var count int64
	err := DB.Model(&PelicanPoolItem{}).
		Where("category = ? AND enabled = ?", category, true).
		Count(&count).Error
	return count, err
}

func pickPelicanPoolItem(items []PelicanPoolItem) PelicanPoolItem {
	if len(items) == 1 {
		return items[0]
	}
	minUsedAt := items[0].LastUsedAt
	for _, item := range items[1:] {
		if item.LastUsedAt < minUsedAt {
			minUsedAt = item.LastUsedAt
		}
	}
	candidates := make([]PelicanPoolItem, 0, len(items))
	for _, item := range items {
		if item.LastUsedAt == minUsedAt {
			candidates = append(candidates, item)
		}
	}
	return candidates[rand.IntN(len(candidates))]
}

func pelicanTruncateTitle(title string) string {
	runes := []rune(title)
	if len(runes) <= 40 {
		return title
	}
	return string(runes[:40])
}

func buildPelicanPoolPrompt(subject, style, scene PelicanPoolItem) string {
	unit := strings.TrimSpace(subject.Unit)
	if unit == "" {
		unit = "一只"
	}
	stylePart := strings.TrimSpace(style.Name)
	if hint := strings.TrimSpace(style.Hint); hint != "" {
		stylePart = fmt.Sprintf("%s（%s）", stylePart, hint)
	}
	scenePart := strings.TrimSpace(scene.Name)
	if hint := strings.TrimSpace(scene.Hint); hint != "" {
		scenePart = fmt.Sprintf("%s（%s）", scenePart, hint)
	}
	template := pelicanPoolPromptTemplates[rand.IntN(len(pelicanPoolPromptTemplates))]
	switch template {
	case pelicanPoolPromptTemplates[2]:
		return fmt.Sprintf(template, stylePart, unit, subject.Name, scenePart)
	default:
		return fmt.Sprintf(template, unit, subject.Name, scenePart, stylePart)
	}
}

// PickPelicanPoolPrompt 从启用的角色、风格、场景池中随机组合一条提示词。
// 每个池子内部优先挑选最久未使用的项，让池子里的元素轮流出现。
func PickPelicanPoolPrompt() (*PelicanPrompt, error) {
	load := func(category string) ([]PelicanPoolItem, error) {
		var rows []PelicanPoolItem
		err := DB.Where("category = ? AND enabled = ?", category, true).
			Order("sort ASC, id ASC").Find(&rows).Error
		return rows, err
	}
	subjects, err := load(PelicanPoolCategorySubject)
	if err != nil {
		return nil, err
	}
	styles, err := load(PelicanPoolCategoryStyle)
	if err != nil {
		return nil, err
	}
	scenes, err := load(PelicanPoolCategoryScene)
	if err != nil {
		return nil, err
	}
	if len(subjects) == 0 || len(styles) == 0 || len(scenes) == 0 {
		return nil, fmt.Errorf("每个提示词池至少需要启用一个项目（角色/动物、风格、场景）")
	}
	subject := pickPelicanPoolItem(subjects)
	style := pickPelicanPoolItem(styles)
	scene := pickPelicanPoolItem(scenes)
	now := time.Now().UnixNano()
	for _, id := range []int64{subject.Id, style.Id, scene.Id} {
		if err := DB.Model(&PelicanPoolItem{}).Where("id = ?", id).
			UpdateColumn("last_used_at", now).Error; err != nil {
			return nil, err
		}
	}
	title := pelicanTruncateTitle(fmt.Sprintf("%s · %s · %s", subject.Name, style.Name, scene.Name))
	return &PelicanPrompt{
		Title:   title,
		Prompt:  buildPelicanPoolPrompt(subject, style, scene),
		Enabled: true,
	}, nil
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
	settings.IntervalMinutes = max(0, row.IntervalMinutes)
	settings.MaxTokens = max(0, row.MaxTokens)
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

func ListQueuedPelicanDrawingIDs() ([]int64, error) {
	var ids []int64
	err := DB.Model(&PelicanDrawing{}).
		Where("status = ?", "queued").
		Order("id ASC").
		Pluck("id", &ids).Error
	return ids, err
}

// ClaimQueuedPelicanDrawing 用状态条件更新原子抢占任务，避免多个 worker 或重启切换时重复调用上游。
func ClaimQueuedPelicanDrawing(id int64, startedAt int64) (*PelicanDrawing, bool, error) {
	result := DB.Model(&PelicanDrawing{}).
		Where("id = ? AND status = ?", id, "queued").
		Updates(map[string]any{
			"status":     "running",
			"started_at": startedAt,
			"error":      "",
			"progress":   "",
		})
	if result.Error != nil {
		return nil, false, result.Error
	}
	if result.RowsAffected == 0 {
		return nil, false, nil
	}
	row, err := GetPelicanDrawing(id)
	if err != nil {
		return nil, false, err
	}
	return row, true, nil
}

func RecoverInterruptedPelicanDrawings() error {
	return DB.Model(&PelicanDrawing{}).
		Where("status = ?", "running").
		Updates(map[string]any{
			"status":      "failed",
			"error":       "服务重启，任务已中断",
			"progress":    "",
			"finished_at": common.GetTimestamp(),
		}).Error
}

func pelicanDrawingMetaQuery() *gorm.DB {
	return DB.Model(&PelicanDrawing{}).Select([]string{
		"id", commonGroupCol, "model", "model_display", "prompt_id", "prompt_title",
		"prompt", "effort", "max_tokens", "duration_ms", "status", "error", "progress", "trigger",
		"review_status", "reviewed_at", "created_at", "started_at", "finished_at",
	})
}

func ListPelicanGroups(limitPerGroup int) ([]PelicanGroupSummary, error) {
	if limitPerGroup <= 0 || limitPerGroup > 100 {
		limitPerGroup = PelicanGroupPreviewLimit
	}
	var groups []string
	publicStatuses := []string{PelicanReviewApproved, PelicanReviewAuto}
	if err := DB.Model(&PelicanDrawing{}).
		Where("status = ? AND review_status IN ?", "done", publicStatuses).
		Distinct(commonGroupCol).
		Pluck(commonGroupCol, &groups).Error; err != nil {
		return nil, err
	}
	sort.Strings(groups)
	result := make([]PelicanGroupSummary, 0, len(groups))
	for _, group := range groups {
		base := DB.Model(&PelicanDrawing{}).
			Where(commonGroupCol+" = ? AND status = ? AND review_status IN ?", group, "done", publicStatuses)
		var total int64
		if err := base.Count(&total).Error; err != nil {
			return nil, err
		}
		if total == 0 {
			continue
		}
		var drawings []PelicanDrawing
		if err := pelicanDrawingMetaQuery().
			Where(commonGroupCol+" = ? AND status = ? AND review_status IN ?", group, "done", publicStatuses).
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
	publicStatuses := []string{PelicanReviewApproved, PelicanReviewAuto}
	query := DB.Model(&PelicanDrawing{}).Where("status = ? AND review_status IN ?", "done", publicStatuses)
	if group != "" {
		query = query.Where(commonGroupCol+" = ?", group)
	}
	var total int64
	if err := query.Count(&total).Error; err != nil {
		return PelicanDrawingPage{}, err
	}
	rowsQuery := pelicanDrawingMetaQuery().Where("status = ? AND review_status IN ?", "done", publicStatuses)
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
