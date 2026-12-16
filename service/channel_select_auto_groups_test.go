package service

import (
	"fmt"
	"maps"
	"math/rand"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/constant"
	"github.com/QuantumNous/new-api/model"
	"github.com/QuantumNous/new-api/setting"
	"github.com/QuantumNous/new-api/setting/ratio_setting"
	"github.com/gin-gonic/gin"
	"github.com/glebarez/sqlite"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	"gorm.io/gorm"
)

func setupChannelSelectAutoGroupsTest(t *testing.T) *gorm.DB {
	t.Helper()

	originalDB := model.DB
	originalDatabaseType := common.MainDatabaseType()
	common.OptionMapRWMutex.Lock()
	originalOptionMap := maps.Clone(common.OptionMap)
	common.OptionMap = make(map[string]string)
	common.OptionMapRWMutex.Unlock()
	originalMemoryCacheEnabled := common.MemoryCacheEnabled
	originalRetryTimes := common.RetryTimes
	originalAutoGroups := setting.AutoGroups2JsonString()
	originalUsableGroups := setting.UserUsableGroups2JSONString()
	originalGroupRatios := ratio_setting.GroupRatio2JSONString()
	originalMaxTokenAutoGroups := setting.GetMaxTokenAutoGroups()
	originalGroupRouting := model.CurrentRequestPolicy().Options["group_routing_setting.by_group"]
	common.SetMainDatabaseType(common.DatabaseTypeSQLite)
	model.InitColumnNamesForTest()

	dsn := fmt.Sprintf("file:%s?mode=memory&cache=shared", strings.ReplaceAll(t.Name(), "/", "_"))
	db, err := gorm.Open(sqlite.Open(dsn), &gorm.Config{})
	require.NoError(t, err)
	require.NoError(t, db.AutoMigrate(&model.Channel{}, &model.Ability{}, &model.Option{}, &model.SystemTask{}))
	model.DB = db
	common.MemoryCacheEnabled = true
	require.NoError(t, model.UpdateRequestPolicyOptions(map[string]string{
		"group_routing_setting.by_group": "{}",
	}))
	common.RetryTimes = 0

	require.NoError(t, setting.UpdateAutoGroupsByJsonString(`[]`))
	require.NoError(t, setting.UpdateUserUsableGroupsByJSONString(`{"default":"Default","vip":"VIP"}`))
	require.NoError(t, ratio_setting.UpdateGroupRatioByJSONString(`{"default":1,"vip":2}`))
	require.NoError(t, setting.UpdateMaxTokenAutoGroups("2"))

	t.Cleanup(func() {
		require.NoError(t, model.UpdateRequestPolicyOptions(map[string]string{
			"group_routing_setting.by_group": originalGroupRouting,
		}))
		model.DB = originalDB
		common.SetMainDatabaseType(originalDatabaseType)
		model.InitColumnNamesForTest()
		common.OptionMapRWMutex.Lock()
		common.OptionMap = originalOptionMap
		common.OptionMapRWMutex.Unlock()
		common.MemoryCacheEnabled = originalMemoryCacheEnabled
		common.RetryTimes = originalRetryTimes
		require.NoError(t, setting.UpdateAutoGroupsByJsonString(originalAutoGroups))
		require.NoError(t, setting.UpdateUserUsableGroupsByJSONString(originalUsableGroups))
		require.NoError(t, ratio_setting.UpdateGroupRatioByJSONString(originalGroupRatios))
		require.NoError(t, setting.UpdateMaxTokenAutoGroups(fmt.Sprintf("%d", originalMaxTokenAutoGroups)))

		if originalMemoryCacheEnabled && originalDB != nil &&
			originalDB.Migrator().HasTable(&model.Channel{}) && originalDB.Migrator().HasTable(&model.Ability{}) {
			model.InitChannelCache()
		}
		sqlDB, err := db.DB()
		if err == nil {
			require.NoError(t, sqlDB.Close())
		}
	})

	return db
}

func createChannelSelectAutoGroupsChannel(t *testing.T, db *gorm.DB, id int, group, modelName string) {
	t.Helper()
	priority := int64(0)
	weight := uint(100)
	require.NoError(t, db.Create(&model.Channel{
		Id:       id,
		Type:     constant.ChannelTypeOpenAI,
		Key:      fmt.Sprintf("key-%d", id),
		Status:   common.ChannelStatusEnabled,
		Name:     fmt.Sprintf("channel-%d", id),
		Weight:   &weight,
		Models:   modelName,
		Group:    group,
		Priority: &priority,
	}).Error)
	require.NoError(t, db.Create(&model.Ability{
		Group:     group,
		Model:     modelName,
		ChannelId: id,
		Enabled:   true,
		Priority:  &priority,
		Weight:    weight,
	}).Error)
}

func TestCacheGetRandomSatisfiedChannelUsesTokenAutoGroupsWhenGlobalAutoIsEmpty(t *testing.T) {
	db := setupChannelSelectAutoGroupsTest(t)
	const modelName = "auto-groups-runtime-model"
	createChannelSelectAutoGroupsChannel(t, db, 2101, "vip", modelName)
	createChannelSelectAutoGroupsChannel(t, db, 2102, "default", modelName)
	model.InitChannelCache()

	gin.SetMode(gin.TestMode)
	ctx, _ := gin.CreateTestContext(httptest.NewRecorder())
	common.SetContextKey(ctx, constant.ContextKeyUserGroup, "default")
	common.SetContextKey(ctx, constant.ContextKeyTokenAutoGroups, []string{"vip", "default"})
	common.SetContextKey(ctx, constant.ContextKeyTokenCrossGroupRetry, true)

	retry := 0
	param := &RetryParam{
		Ctx:         ctx,
		TokenGroup:  "auto",
		ModelName:   modelName,
		RequestPath: "/v1/chat/completions",
		Retry:       &retry,
	}

	first, selectedGroup, err := CacheGetRandomSatisfiedChannel(param)
	require.NoError(t, err)
	require.NotNil(t, first)
	assert.Equal(t, 2101, first.Id)
	assert.Equal(t, "vip", selectedGroup)
	assert.Equal(t, "vip", common.GetContextKeyString(ctx, constant.ContextKeyAutoGroup))
	assert.Empty(t, setting.GetAutoGroups(), "the selection must not depend on the global Auto list")

	param.IncreaseRetry()
	second, selectedGroup, err := CacheGetRandomSatisfiedChannel(param)
	require.NoError(t, err)
	require.NotNil(t, second)
	assert.Equal(t, 2102, second.Id)
	assert.Equal(t, "default", selectedGroup)
	assert.Equal(t, "default", common.GetContextKeyString(ctx, constant.ContextKeyAutoGroup))
}

func TestOrderAutoGroupsByPolicyPreservesFallbackSlotsAndPriority(t *testing.T) {
	groups := []string{"primary", "legacy", "disabled", "backup", "legacy-last"}
	routing := map[string]model.GroupRoutingRule{
		"primary":  {Priority: 5, Weight: 1},
		"disabled": {Priority: 0, Weight: 0},
		"backup":   {Priority: 1, Weight: 1},
	}

	ordered := orderAutoGroupsByPolicy(groups, routing, rand.New(rand.NewSource(1)).Int63n)
	assert.Equal(t, []string{"backup", "legacy", "primary", "legacy-last"}, ordered)
	assert.Equal(t, []string{"primary", "legacy", "disabled", "backup", "legacy-last"}, orderAutoGroupsByPolicy(groups, nil, rand.New(rand.NewSource(1)).Int63n))
}

func TestWeightedAutoGroupSelectionUsesConfiguredRatios(t *testing.T) {
	groups := []weightedAutoGroup{{name: "one", weight: 1}, {name: "three", weight: 3}}
	selected := []int{0, 0}
	for draw := int64(0); draw < 4; draw++ {
		selected[weightedAutoGroupIndex(groups, draw)]++
	}
	assert.Equal(t, []int{1, 3}, selected)
}

func TestAutoRoutingSkipsUnavailablePrimaryBeforeDispatch(t *testing.T) {
	db := setupChannelSelectAutoGroupsTest(t)
	const modelName = "auto-groups-backup-model"
	createChannelSelectAutoGroupsChannel(t, db, 2201, "default", modelName)
	model.InitChannelCache()

	gin.SetMode(gin.TestMode)
	ctx, _ := gin.CreateTestContext(httptest.NewRecorder())
	common.SetContextKey(ctx, constant.ContextKeyUserGroup, "default")
	common.SetContextKey(ctx, constant.ContextKeyTokenAutoGroups, []string{"vip", "default"})
	common.SetContextKey(ctx, constant.ContextKeyTokenCrossGroupRetry, false)
	retry := 0
	channel, group, err := CacheGetRandomSatisfiedChannel(&RetryParam{
		Ctx: ctx, TokenGroup: "auto", ModelName: modelName, Retry: &retry,
	})
	require.NoError(t, err)
	require.NotNil(t, channel)
	assert.Equal(t, 2201, channel.Id)
	assert.Equal(t, "default", group)
}

func TestAutoRoutingStaysOnSelectedGroupAfterUpstreamDispatch(t *testing.T) {
	db := setupChannelSelectAutoGroupsTest(t)
	const modelName = "auto-groups-dispatched-model"
	createChannelSelectAutoGroupsChannel(t, db, 2301, "vip", modelName)
	createChannelSelectAutoGroupsChannel(t, db, 2302, "default", modelName)
	model.InitChannelCache()

	gin.SetMode(gin.TestMode)
	ctx, _ := gin.CreateTestContext(httptest.NewRecorder())
	common.SetContextKey(ctx, constant.ContextKeyUserGroup, "default")
	common.SetContextKey(ctx, constant.ContextKeyTokenAutoGroups, []string{"vip", "default"})
	common.SetContextKey(ctx, constant.ContextKeyTokenCrossGroupRetry, false)
	retry := 0
	param := &RetryParam{Ctx: ctx, TokenGroup: "auto", ModelName: modelName, Retry: &retry}

	_, group, err := CacheGetRandomSatisfiedChannel(param)
	require.NoError(t, err)
	assert.Equal(t, "vip", group)
	common.SetContextKey(ctx, constant.ContextKeyUpstreamDispatched, true)
	common.SetContextKey(ctx, constant.ContextKeyAutoGroupIndex, 1)
	param.IncreaseRetry()

	channel, group, err := CacheGetRandomSatisfiedChannel(param)
	require.NoError(t, err)
	require.NotNil(t, channel)
	assert.Equal(t, 2301, channel.Id)
	assert.Equal(t, "vip", group)
}

func TestAutoRoutingSkipsZeroWeightGroupButManualGroupStillWorks(t *testing.T) {
	db := setupChannelSelectAutoGroupsTest(t)
	const modelName = "auto-groups-zero-weight-model"
	createChannelSelectAutoGroupsChannel(t, db, 2401, "vip", modelName)
	createChannelSelectAutoGroupsChannel(t, db, 2402, "default", modelName)
	model.InitChannelCache()
	require.NoError(t, model.UpdateRequestPolicyOptions(map[string]string{
		"group_routing_setting.by_group": `{"vip":{"priority":0,"weight":0}}`,
	}))

	gin.SetMode(gin.TestMode)
	autoCtx, _ := gin.CreateTestContext(httptest.NewRecorder())
	common.SetContextKey(autoCtx, constant.ContextKeyUserGroup, "default")
	common.SetContextKey(autoCtx, constant.ContextKeyTokenAutoGroups, []string{"vip", "default"})
	autoRetry := 0
	autoChannel, autoGroup, err := CacheGetRandomSatisfiedChannel(&RetryParam{
		Ctx: autoCtx, TokenGroup: "auto", ModelName: modelName, Retry: &autoRetry,
	})
	require.NoError(t, err)
	require.NotNil(t, autoChannel)
	assert.Equal(t, "default", autoGroup)

	manualCtx, _ := gin.CreateTestContext(httptest.NewRecorder())
	manualRetry := 0
	manualChannel, manualGroup, err := CacheGetRandomSatisfiedChannel(&RetryParam{
		Ctx: manualCtx, TokenGroup: "vip", ModelName: modelName, Retry: &manualRetry,
	})
	require.NoError(t, err)
	require.NotNil(t, manualChannel)
	assert.Equal(t, 2401, manualChannel.Id)
	assert.Equal(t, "vip", manualGroup)
}
