package ratio_setting

import (
	"errors"
	"fmt"
	"sort"
	"strings"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/types"
)

// 媒体类型标签：给分组打标后，媒体处理页（图像/音频/视频）只列出
// 打了对应标签的分组与模型。未打任何标签的分组保持纯文本用途。
const (
	MediaTagImage = "image"
	MediaTagAudio = "audio"
	MediaTagVideo = "video"
)

// MediaTags 是合法标签集合，顺序即前端展示顺序。
var MediaTags = []string{MediaTagImage, MediaTagAudio, MediaTagVideo}

// defaultGroupMediaTags 分组媒体标签的默认值（空，即所有分组都先是纯文本用途）。
var defaultGroupMediaTags = map[string][]string{}

// GroupMediaSetting 分组 → 媒体类型标签。
// 作为 GroupRatioSetting 的字段存在，不单独注册（原因见 init 处注释）。
type GroupMediaSetting struct {
	GroupMediaTags *types.RWMap[string, []string] `json:"group_media_tags"`
}

// groupMediaSetting 的注册并入 GroupRatioSetting（见 group_ratio.go）：
// GlobalConfig 是 name → 单个对象的 map，同名注册会互相覆盖，
// 因此媒体标签必须作为 GroupRatioSetting 的一个字段存在，
// option key 沿用 group_ratio_setting.group_media_tags。

// mediaTagsMap 返回当前生效的标签映射。
//
// 必须始终从配置结构体上取指针，不能在包级缓存一个副本：配置系统在
// UpdateConfigFromMap 里走 reflect.Pointer 分支，会用 json.Unmarshal 构造
// **新的** RWMap 实例并整体替换字段。缓存旧指针会导致「写入生效、读取为空」
// 的诡异现象（线上表现为媒体分组永远拉不到）。
func mediaTagsMap() *types.RWMap[string, []string] {
	return GetGroupRatioSetting().GroupMediaTags
}

// IsMediaTag 判断标签是否合法。
func IsMediaTag(tag string) bool {
	for _, t := range MediaTags {
		if t == tag {
			return true
		}
	}
	return false
}

// NormalizeMediaTags 去空白、去重、丢弃未知标签，并按固定顺序排列。
func NormalizeMediaTags(tags []string) []string {
	seen := map[string]bool{}
	for _, raw := range tags {
		tag := strings.ToLower(strings.TrimSpace(raw))
		if IsMediaTag(tag) {
			seen[tag] = true
		}
	}
	out := make([]string, 0, len(seen))
	for _, tag := range MediaTags {
		if seen[tag] {
			out = append(out, tag)
		}
	}
	return out
}

// GetGroupMediaTags 返回分组已打的媒体标签（未打标返回空切片）。
func GetGroupMediaTags(group string) []string {
	tags, ok := mediaTagsMap().Get(strings.TrimSpace(group))
	if !ok {
		return []string{}
	}
	return NormalizeMediaTags(tags)
}

// GroupHasMediaTag 判断分组是否打了指定媒体标签。
func GroupHasMediaTag(group, tag string) bool {
	for _, t := range GetGroupMediaTags(group) {
		if t == tag {
			return true
		}
	}
	return false
}

// GetGroupMediaTagsCopy 返回 分组 → 标签 的副本（仅保留非空标签），供接口输出。
func GetGroupMediaTagsCopy() map[string][]string {
	out := map[string][]string{}
	for group, tags := range mediaTagsMap().ReadAll() {
		if normalized := NormalizeMediaTags(tags); len(normalized) > 0 {
			out[group] = normalized
		}
	}
	return out
}

// CheckGroupMediaTags 校验并规范化 分组 → 标签 映射。
func CheckGroupMediaTags(raw map[string][]string) (map[string][]string, error) {
	out := make(map[string][]string, len(raw))
	names := make([]string, 0, len(raw))
	for group := range raw {
		names = append(names, group)
	}
	sort.Strings(names)
	for _, group := range names {
		name := strings.TrimSpace(group)
		if name == "" {
			return nil, errors.New("分组名不能为空")
		}
		if len(name) > 64 {
			return nil, fmt.Errorf("分组名过长：%s", name)
		}
		for _, tag := range raw[group] {
			if !IsMediaTag(strings.ToLower(strings.TrimSpace(tag))) {
				return nil, fmt.Errorf("分组 %s 含未知媒体标签：%s", name, tag)
			}
		}
		if normalized := NormalizeMediaTags(raw[group]); len(normalized) > 0 {
			out[name] = normalized
		}
	}
	return out, nil
}

// CheckGroupMediaTagsJSON 校验 JSON 字符串形式的分组媒体标签配置。
func CheckGroupMediaTagsJSON(jsonStr string) error {
	raw := map[string][]string{}
	if strings.TrimSpace(jsonStr) != "" {
		if err := common.UnmarshalJsonStr(jsonStr, &raw); err != nil {
			return errors.New("分组媒体标签必须是 {分组: [标签]} 的 JSON 对象")
		}
	}
	_, err := CheckGroupMediaTags(raw)
	return err
}

// UpdateGroupMediaTagsByJSONString 用 JSON 字符串覆盖分组媒体标签配置。
func UpdateGroupMediaTagsByJSONString(jsonStr string) error {
	raw := map[string][]string{}
	if strings.TrimSpace(jsonStr) != "" {
		if err := common.UnmarshalJsonStr(jsonStr, &raw); err != nil {
			return errors.New("分组媒体标签必须是 {分组: [标签]} 的 JSON 对象")
		}
	}
	normalized, err := CheckGroupMediaTags(raw)
	if err != nil {
		return err
	}
	return types.LoadFromJsonString(mediaTagsMap(), mustMarshal(normalized))
}

// GroupMediaTags2JSONString 序列化当前配置（供设置页读取）。
func GroupMediaTags2JSONString() string {
	return mustMarshal(GetGroupMediaTagsCopy())
}

func mustMarshal(value any) string {
	b, err := common.Marshal(value)
	if err != nil {
		return "{}"
	}
	return string(b)
}

// IsGroupMonitorExcluded 判断分组是否被管理员排除出模型监控（spec 180）。
// 排除是精确匹配 + 去空白，比较前两侧都 Trim，避免配置里多打空格导致失效。
func IsGroupMonitorExcluded(group string) bool {
	name := strings.TrimSpace(group)
	if name == "" {
		return false
	}
	target := GetGroupRatioSetting()
	for _, excluded := range target.MonitorExcludedGroups {
		if strings.TrimSpace(excluded) == name {
			return true
		}
	}
	return false
}

// CheckMonitorExcludedGroups 校验并规范化「不参与监控的分组」列表。
func CheckMonitorExcludedGroups(raw []string) ([]string, error) {
	out := make([]string, 0, len(raw))
	seen := map[string]bool{}
	for _, item := range raw {
		name := strings.TrimSpace(item)
		if name == "" {
			continue
		}
		if len(name) > 64 {
			return nil, fmt.Errorf("分组名过长：%s", name)
		}
		if seen[name] {
			continue
		}
		seen[name] = true
		out = append(out, name)
	}
	return out, nil
}
