package setting

import (
	"strings"
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func TestCheckSidebarStructureAcceptsValidLayout(t *testing.T) {
	raw := `{"sections":[
	  {"id":"general","items":[
	    {"id":"media","title":"媒体处理","icon":"image","items":[
	      {"id":"media-image","title":"图像处理","url":"/image-generator/image","icon":"image"},
	      {"id":"media-video","title":"视频处理","url":"/image-generator/video","icon":"video"}
	    ]},
	    {"id":"keys","title":"API 密钥","url":"/keys","icon":"key"}
	  ]}
	]}`
	structure, err := CheckSidebarStructure(raw)
	require.NoError(t, err)
	require.Len(t, structure.Sections, 1)
	require.Len(t, structure.Sections[0].Items, 2)

	media := structure.Sections[0].Items[0]
	assert.Equal(t, "media", media.ID)
	assert.Equal(t, "image", media.Icon)
	require.Len(t, media.Items, 2)
	// 子项自动补上父项引用
	assert.Equal(t, "media", media.Items[0].ParentID)
	assert.Equal(t, "/image-generator/image", media.Items[0].URL)
}

func TestCheckSidebarStructureRejectsUnknownSection(t *testing.T) {
	_, err := CheckSidebarStructure(`{"sections":[{"id":"nope","items":[]}]}`)
	require.Error(t, err)
	assert.Contains(t, err.Error(), "未知的侧边栏分组")
}

func TestCheckSidebarStructureRejectsDuplicateIDs(t *testing.T) {
	_, err := CheckSidebarStructure(
		`{"sections":[{"id":"general","items":[
		  {"id":"dup","title":"A","url":"/a"},
		  {"id":"dup","title":"B","url":"/b"}
		]}]}`)
	require.Error(t, err)
	assert.Contains(t, err.Error(), "重复")
}

func TestCheckSidebarStructureRejectsExternalAndScriptURLs(t *testing.T) {
	for _, raw := range []string{
		`{"sections":[{"id":"general","items":[{"id":"a","title":"A","url":"https://evil.com"}]}]}`,
		`{"sections":[{"id":"general","items":[{"id":"a","title":"A","url":"//evil.com"}]}]}`,
		`{"sections":[{"id":"general","items":[{"id":"a","title":"A","url":"javascript:alert(1)"}]}]}`,
	} {
		_, err := CheckSidebarStructure(raw)
		require.Error(t, err, raw)
	}
}

func TestCheckSidebarStructureRejectsMissingURLForLeaf(t *testing.T) {
	_, err := CheckSidebarStructure(
		`{"sections":[{"id":"general","items":[{"id":"a","title":"A"}]}]}`)
	require.Error(t, err)
	assert.Contains(t, err.Error(), "缺少跳转地址")
}

func TestCheckSidebarStructureRejectsThreeLevels(t *testing.T) {
	raw := `{"sections":[{"id":"general","items":[
	  {"id":"p","title":"P","items":[
	    {"id":"c","title":"C","url":"/c","items":[{"id":"g","title":"G","url":"/g"}]}
	  ]}
	]}]}`
	_, err := CheckSidebarStructure(raw)
	require.Error(t, err)
	assert.Contains(t, err.Error(), "不能包含下级条目")
}

func TestCheckSidebarStructureRejectsBadIconAndTitle(t *testing.T) {
	_, err := CheckSidebarStructure(
		`{"sections":[{"id":"general","items":[{"id":"a","title":"A","url":"/a","icon":"bad icon!"}]}]}`)
	require.Error(t, err)
	assert.Contains(t, err.Error(), "图标名非法")

	_, err = CheckSidebarStructure(
		`{"sections":[{"id":"general","items":[{"id":"a","title":"   ","url":"/a"}]}]}`)
	require.Error(t, err)
	assert.Contains(t, err.Error(), "缺少标题")
}

func TestCheckSidebarStructureAcceptsEmptyAsReset(t *testing.T) {
	structure, err := CheckSidebarStructure("")
	require.NoError(t, err)
	assert.Empty(t, structure.Sections)
}

func TestSidebarStructureOptionKeyIsStable(t *testing.T) {
	// option key 是与前端/数据库的契约，不随实现变化
	assert.Equal(t, "sidebar_structure", SidebarStructureOptionKey)
	assert.Equal(t, []string{"chat", "general", "personal", "admin"}, SidebarSections())
	assert.True(t, IsSidebarSection("admin"))
	assert.False(t, IsSidebarSection("other"))
	assert.True(t, strings.HasPrefix(SidebarStructureDefaultsJSON(), "{"))
}
