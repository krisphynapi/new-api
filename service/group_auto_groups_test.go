package service

import (
	"fmt"
	"net/http/httptest"
	"sort"
	"testing"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/constant"
	"github.com/QuantumNous/new-api/i18n"
	"github.com/QuantumNous/new-api/model"
	"github.com/QuantumNous/new-api/setting"
	"github.com/QuantumNous/new-api/setting/ratio_setting"
	"github.com/gin-gonic/gin"
	"github.com/glebarez/sqlite"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	"gorm.io/gorm"
)

func configureRequestAutoGroupsTest(t *testing.T) {
	t.Helper()
	originalMax := setting.GetMaxTokenAutoGroups()
	originalAutoGroups := setting.AutoGroups2JsonString()
	originalUsableGroups := setting.UserUsableGroups2JSONString()
	originalRatios := ratio_setting.GroupRatio2JSONString()
	require.NoError(t, setting.UpdateMaxTokenAutoGroups("2"))
	require.NoError(t, setting.UpdateAutoGroupsByJsonString(`["vip","default","svip"]`))
	require.NoError(t, setting.UpdateUserUsableGroupsByJSONString(`{"default":"Default","vip":"VIP","svip":"SVIP"}`))
	require.NoError(t, ratio_setting.UpdateGroupRatioByJSONString(`{"default":1,"vip":1,"svip":1}`))
	t.Cleanup(func() {
		require.NoError(t, setting.UpdateMaxTokenAutoGroups(fmt.Sprintf("%d", originalMax)))
		require.NoError(t, setting.UpdateAutoGroupsByJsonString(originalAutoGroups))
		require.NoError(t, setting.UpdateUserUsableGroupsByJSONString(originalUsableGroups))
		require.NoError(t, ratio_setting.UpdateGroupRatioByJSONString(originalRatios))
	})
}

func newRequestAutoGroupsContext() *gin.Context {
	gin.SetMode(gin.TestMode)
	ctx, _ := gin.CreateTestContext(httptest.NewRecorder())
	return ctx
}

func TestGetRequestAutoGroupsInheritedListIsNotLimited(t *testing.T) {
	configureRequestAutoGroupsTest(t)
	ctx := newRequestAutoGroupsContext()

	groups := GetRequestAutoGroups(ctx, "default")

	assert.Equal(t, []string{"vip", "default", "svip"}, groups)
}

func TestGetRequestAutoGroupsFiltersBeforeApplyingCurrentLimit(t *testing.T) {
	configureRequestAutoGroupsTest(t)
	ctx := newRequestAutoGroupsContext()
	common.SetContextKey(ctx, constant.ContextKeyTokenAutoGroups, []string{"revoked", "vip", "default", "svip"})
	require.NoError(t, setting.UpdateAutoGroupsByJsonString(`[]`))

	groups := GetRequestAutoGroups(ctx, "default")

	assert.Equal(t, []string{"vip", "default"}, groups)
	require.NoError(t, setting.UpdateMaxTokenAutoGroups("1"))
	assert.Equal(t, []string{"vip"}, GetRequestAutoGroups(ctx, "default"))
}

func TestGetRequestAutoGroupsDoesNotFallBackAfterPermissionChange(t *testing.T) {
	configureRequestAutoGroupsTest(t)
	ctx := newRequestAutoGroupsContext()
	common.SetContextKey(ctx, constant.ContextKeyTokenAutoGroups, []string{"vip"})
	require.NoError(t, setting.UpdateUserUsableGroupsByJSONString(`{"default":"Default"}`))

	groups := GetRequestAutoGroups(ctx, "default")

	assert.Empty(t, groups)
}

// spec 278：多分组的模型拉取必须是**并集**（求同存异）。
// A 组有 model-a/model-b，B 组有 model-b/model-c，选 A+B 应拿到 a、b、c。
func TestGetGroupsEnabledModelsIsUnion(t *testing.T) {
	db, err := gorm.Open(sqlite.Open(":memory:"), &gorm.Config{})
	require.NoError(t, err)
	prev := model.DB
	model.DB = db
	t.Cleanup(func() { model.DB = prev })
	common.SetDatabaseTypes(common.DatabaseTypeSQLite, common.DatabaseTypeSQLite)
	model.InitColumnNamesForTest()
	require.NoError(t, db.AutoMigrate(&model.Ability{}))

	rows := []model.Ability{
		{Group: "group-a", Model: "model-a", ChannelId: 1, Enabled: true},
		{Group: "group-a", Model: "model-b", ChannelId: 1, Enabled: true},
		{Group: "group-b", Model: "model-b", ChannelId: 2, Enabled: true},
		{Group: "group-b", Model: "model-c", ChannelId: 2, Enabled: true},
		{Group: "group-b", Model: "model-disabled", ChannelId: 2, Enabled: false},
	}
	require.NoError(t, db.Create(&rows).Error)

	got := GetGroupsEnabledModels([]string{"group-a", "group-b"})
	sort.Strings(got)
	assert.Equal(t, []string{"model-a", "model-b", "model-c"}, got,
		"多分组应取并集并去重，且排除未启用的能力")

	// 单分组仍然只返回该组模型
	only := GetGroupsEnabledModels([]string{"group-a"})
	sort.Strings(only)
	assert.Equal(t, []string{"model-a", "model-b"}, only)
}

// spec 278：多分组全部无渠道时，报错必须点名「是哪几个分组」，不能只说 auto。
func TestNoAvailableChannelMultiGroupMessageNamesGroups(t *testing.T) {
	require.NoError(t, i18n.Init())
	msg := i18n.Translate("zh-CN", i18n.MsgDistributorNoAvailableChannelMultiGroup, map[string]any{
		"Group":  "auto",
		"Model":  "deepseek-flash",
		"Groups": "free、deepseek",
		"Count":  2,
	})
	assert.Contains(t, msg, "free")
	assert.Contains(t, msg, "deepseek")
	assert.Contains(t, msg, "deepseek-flash")
	assert.Contains(t, msg, "2 个分组")
	assert.NotContains(t, msg, "分组 auto 下")
}
