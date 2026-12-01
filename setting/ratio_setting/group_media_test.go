package ratio_setting

import (
	"testing"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/types"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func TestNormalizeMediaTagsKeepsKnownTagsInFixedOrder(t *testing.T) {
	assert.Equal(t, []string{"image", "video"}, NormalizeMediaTags([]string{" Video ", "image", "image", "unknown"}))
	assert.Empty(t, NormalizeMediaTags([]string{"chat", ""}))
}

func TestCheckGroupMediaTagsRejectsUnknownTagAndBlankGroup(t *testing.T) {
	_, err := CheckGroupMediaTags(map[string][]string{"audio": {"tts"}})
	require.Error(t, err)

	_, err = CheckGroupMediaTags(map[string][]string{"  ": {"audio"}})
	require.Error(t, err)
}

func TestCheckGroupMediaTagsDropsEmptyGroupsAndNormalizes(t *testing.T) {
	out, err := CheckGroupMediaTags(map[string][]string{
		" audio ": {"Audio", "video"},
		"empty":   {},
	})
	require.NoError(t, err)
	assert.Equal(t, map[string][]string{"audio": {"audio", "video"}}, out)
}

func TestGroupMediaTagsRoundTripThroughJSON(t *testing.T) {
	previous := GroupMediaTags2JSONString()
	t.Cleanup(func() {
		require.NoError(t, UpdateGroupMediaTagsByJSONString(previous))
	})

	require.NoError(t, UpdateGroupMediaTagsByJSONString(`{"img-group":["image"],"av":["audio","video"]}`))

	assert.True(t, GroupHasMediaTag("img-group", "image"))
	assert.True(t, GroupHasMediaTag("av", "video"))
	assert.False(t, GroupHasMediaTag("av", "image"))
	assert.Equal(t, []string{"audio", "video"}, GetGroupMediaTags("av"))
	assert.Empty(t, GetGroupMediaTags("missing"))
}

func TestCheckGroupMediaTagsJSONRejectsBrokenPayload(t *testing.T) {
	require.Error(t, CheckGroupMediaTagsJSON(`["image"]`))
	require.Error(t, CheckGroupMediaTagsJSON(`{"g":["nope"]}`))
	require.NoError(t, CheckGroupMediaTagsJSON(`{"g":["image","video"]}`))
	require.NoError(t, CheckGroupMediaTagsJSON(``))
}

// TestGroupMediaTagsSurviveConfigPointerReplacement 锁定 spec 179 的一个真实缺陷：
// 配置系统在 UpdateConfigFromMap 里走 reflect.Pointer 分支，会用 json.Unmarshal
// 构造**新的** RWMap 实例并整体替换字段。若读取路径缓存了旧指针，
// 就会出现「保存成功但永远读不到标签」，线上表现为媒体分组恒为空。
func TestGroupMediaTagsSurviveConfigPointerReplacement(t *testing.T) {
	previous := GroupMediaTags2JSONString()
	t.Cleanup(func() {
		require.NoError(t, UpdateGroupMediaTagsByJSONString(previous))
	})

	// 模拟保存动作：走真实入口。
	require.NoError(t, UpdateGroupMediaTagsByJSONString(`{"audio":["audio"]}`))

	// 模拟配置系统的指针替换：直接给结构体字段塞一个全新的 RWMap。
	replacement := types.NewRWMap[string, []string]()
	require.NoError(t, common.UnmarshalJsonStr(
		`{"video generations":["video"]}`, replacement))
	GetGroupRatioSetting().GroupMediaTags = replacement

	// 读取必须跟随新的指针，而不是继续读被替换掉的旧对象。
	assert.True(t, GroupHasMediaTag("video generations", "video"))
	assert.False(t, GroupHasMediaTag("audio", "audio"),
		"旧指针的内容不应再被读到")
}
