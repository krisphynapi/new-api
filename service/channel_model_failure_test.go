package service

import (
	"errors"
	"fmt"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/constant"
	"github.com/QuantumNous/new-api/model"
	"github.com/QuantumNous/new-api/relaykit/dto"
	"github.com/QuantumNous/new-api/relaykit/types"

	"github.com/gin-gonic/gin"
	"github.com/glebarez/sqlite"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	"gorm.io/gorm"
)

func setupChannelModelFailureTest(t *testing.T) *gorm.DB {
	t.Helper()

	originalDB := model.DB
	originalMemoryCacheEnabled := common.MemoryCacheEnabled

	dsn := fmt.Sprintf("file:%s?mode=memory&cache=shared", strings.ReplaceAll(t.Name(), "/", "_"))
	db, err := gorm.Open(sqlite.Open(dsn), &gorm.Config{})
	require.NoError(t, err)
	require.NoError(t, db.AutoMigrate(&model.Channel{}, &model.Ability{}, &model.User{}))
	model.DB = db
	common.MemoryCacheEnabled = false

	t.Cleanup(func() {
		model.DB = originalDB
		common.MemoryCacheEnabled = originalMemoryCacheEnabled
		channelModelFailureCounters.mu.Lock()
		channelModelFailureCounters.counts = make(map[channelModelFailureKey]int)
		channelModelFailureCounters.mu.Unlock()
		if sqlDB, err := db.DB(); err == nil {
			require.NoError(t, sqlDB.Close())
		}
	})
	return db
}

// createGuardChannel creates an enabled channel serving models in groups with
// the failure guard switched on.
func createGuardChannel(t *testing.T, name string, groups string, models string, threshold int) *model.Channel {
	t.Helper()
	channel := &model.Channel{
		Name:   name,
		Key:    "sk-test",
		Status: common.ChannelStatusEnabled,
		Group:  groups,
		Models: models,
	}
	if threshold > 0 {
		channel.SetSetting(dto.ChannelSettings{
			ModelFailureRemovalEnabled: true,
			ModelFailureThreshold:      threshold,
		})
	}
	require.NoError(t, model.DB.Create(channel).Error)
	require.NoError(t, channel.UpdateAbilities(nil))
	return channel
}

func newModelFailureContext(channelId int, modelName string) *gin.Context {
	c, _ := gin.CreateTestContext(httptest.NewRecorder())
	c.Set("channel_id", channelId)
	common.SetContextKey(c, constant.ContextKeyOriginalModel, modelName)
	return c
}

func upstreamError(statusCode int, message string) *types.NewAPIError {
	return types.NewErrorWithStatusCode(errors.New(message), types.ErrorCodeBadResponseStatusCode, statusCode)
}

func TestIsChannelModelFailureClassifiesUpstreamErrors(t *testing.T) {
	for _, test := range []struct {
		name       string
		statusCode int
		message    string
		want       bool
	}{
		{name: "upstream 500", statusCode: 500, message: "internal error", want: true},
		{name: "upstream 502", statusCode: 502, message: "bad gateway", want: true},
		{name: "upstream 503", statusCode: 503, message: "overloaded", want: true},
		{name: "upstream 504", statusCode: 504, message: "gateway timeout", want: true},
		{name: "upstream 404 model not found", statusCode: 404, message: "model not found: gpt-x", want: true},
		{name: "upstream 400 unsupported model", statusCode: 400, message: "this model is not supported", want: true},
		{name: "rate limited", statusCode: 429, message: "too many requests", want: false},
		{name: "unauthorized", statusCode: 401, message: "invalid api key", want: false},
		{name: "payment required", statusCode: 402, message: "insufficient balance", want: false},
		{name: "forbidden", statusCode: 403, message: "region blocked", want: false},
		{name: "invalid request", statusCode: 400, message: "messages is required", want: false},
		{name: "success", statusCode: 200, message: "ok", want: false},
	} {
		t.Run(test.name, func(t *testing.T) {
			assert.Equal(t, test.want, IsChannelModelFailure(upstreamError(test.statusCode, test.message)))
		})
	}

	assert.False(t, IsChannelModelFailure(nil))
	assert.True(t, IsChannelModelFailure(types.NewError(errors.New("dial tcp: connection refused"), types.ErrorCodeChannelNoAvailableKey)))
}

func TestTrackChannelModelFailureRemovesOnlyTheFailingModel(t *testing.T) {
	setupChannelModelFailureTest(t)
	guarded := createGuardChannel(t, "guarded", "default", "model-a,model-b", 3)
	createGuardChannel(t, "backup", "default", "model-a,model-b", 0)

	channelError := types.ChannelError{ChannelId: guarded.Id, AutoBan: true}
	c := newModelFailureContext(guarded.Id, "model-a")

	TrackChannelModelFailure(c, channelError, upstreamError(502, "bad gateway"))
	TrackChannelModelFailure(c, channelError, upstreamError(503, "overloaded"))

	stored, err := model.GetChannelById(guarded.Id, true)
	require.NoError(t, err)
	assert.Equal(t, "model-a,model-b", stored.Models, "model must stay until the threshold is reached")

	TrackChannelModelFailure(c, channelError, upstreamError(502, "bad gateway"))

	stored, err = model.GetChannelById(guarded.Id, true)
	require.NoError(t, err)
	assert.Equal(t, "model-b", stored.Models, "only the failing model is removed")
	assert.Equal(t, common.ChannelStatusEnabled, stored.Status, "the channel itself is never disabled")

	removals := stored.GetSetting().ModelFailureRemovals
	require.Len(t, removals, 1)
	assert.Equal(t, "model-a", removals[0].Model)
	assert.Equal(t, 3, removals[0].FailureCount)
	assert.Equal(t, int64(dto.ModelFailureRestoreCooldown.Seconds()), removals[0].RestoreAt-removals[0].RemovedAt)

	abilities := model.GetAllEnableAbilities()
	served := make([]string, 0, len(abilities))
	for _, ability := range abilities {
		if ability.ChannelId == guarded.Id {
			served = append(served, ability.Model)
		}
	}
	assert.Equal(t, []string{"model-b"}, served, "routing must stop offering the removed model")
}

func TestTrackChannelModelFailureKeepsTheLastProvider(t *testing.T) {
	setupChannelModelFailureTest(t)
	only := createGuardChannel(t, "only", "default", "model-a", 2)

	channelError := types.ChannelError{ChannelId: only.Id, AutoBan: true}
	c := newModelFailureContext(only.Id, "model-a")
	for range 5 {
		TrackChannelModelFailure(c, channelError, upstreamError(502, "bad gateway"))
	}

	stored, err := model.GetChannelById(only.Id, true)
	require.NoError(t, err)
	assert.Equal(t, "model-a", stored.Models, "the last provider of a model is never removed")
	assert.Empty(t, stored.GetSetting().ModelFailureRemovals)
}

func TestTrackChannelModelFailureRequiresFallbackInEveryGroup(t *testing.T) {
	setupChannelModelFailureTest(t)
	guarded := createGuardChannel(t, "multi-group", "default,vip", "model-a", 2)
	createGuardChannel(t, "backup-default", "default", "model-a", 0)

	channelError := types.ChannelError{ChannelId: guarded.Id, AutoBan: true}
	c := newModelFailureContext(guarded.Id, "model-a")
	for range 3 {
		TrackChannelModelFailure(c, channelError, upstreamError(502, "bad gateway"))
	}

	stored, err := model.GetChannelById(guarded.Id, true)
	require.NoError(t, err)
	assert.Equal(t, "model-a", stored.Models, "the vip group would lose its only provider")
}

func TestTrackChannelModelFailureIgnoresCallerErrorsAndDisabledGuard(t *testing.T) {
	setupChannelModelFailureTest(t)
	disabled := createGuardChannel(t, "disabled-guard", "default", "model-a", 0)
	guarded := createGuardChannel(t, "guarded", "default", "model-b", 2)
	createGuardChannel(t, "backup", "default", "model-b", 0)

	channelError := types.ChannelError{ChannelId: disabled.Id}
	c := newModelFailureContext(disabled.Id, "model-a")
	for range 10 {
		TrackChannelModelFailure(c, channelError, upstreamError(502, "bad gateway"))
	}
	stored, err := model.GetChannelById(disabled.Id, true)
	require.NoError(t, err)
	assert.Equal(t, "model-a", stored.Models, "a channel without the switch is untouched")

	channelError = types.ChannelError{ChannelId: guarded.Id}
	c = newModelFailureContext(guarded.Id, "model-b")
	for range 10 {
		TrackChannelModelFailure(c, channelError, upstreamError(429, "rate limited"))
		TrackChannelModelFailure(c, channelError, upstreamError(401, "invalid api key"))
	}
	stored, err = model.GetChannelById(guarded.Id, true)
	require.NoError(t, err)
	assert.Equal(t, "model-b", stored.Models, "rate limits and auth errors never remove a model")
}

func TestSuccessfulRequestResetsConsecutiveFailures(t *testing.T) {
	setupChannelModelFailureTest(t)
	guarded := createGuardChannel(t, "guarded", "default,model-reset", "model-a", 3)
	createGuardChannel(t, "backup", "model-reset", "model-a", 0)

	channelError := types.ChannelError{ChannelId: guarded.Id}
	failureCtx := newModelFailureContext(guarded.Id, "model-a")

	TrackChannelModelFailure(failureCtx, channelError, upstreamError(502, "bad gateway"))
	TrackChannelModelFailure(failureCtx, channelError, upstreamError(502, "bad gateway"))
	assert.Equal(t, 2, channelModelFailureCount(guarded.Id, "model-a"))

	ResetChannelModelFailureForRequest(newModelFailureContext(guarded.Id, "model-a"))
	assert.Equal(t, 0, channelModelFailureCount(guarded.Id, "model-a"))

	TrackChannelModelFailure(failureCtx, channelError, upstreamError(502, "bad gateway"))
	TrackChannelModelFailure(failureCtx, channelError, upstreamError(502, "bad gateway"))

	stored, err := model.GetChannelById(guarded.Id, true)
	require.NoError(t, err)
	assert.Equal(t, "model-a", stored.Models, "a success in between restarts the count")
}

func TestRestoreTaskPutsModelBackAfterCooldown(t *testing.T) {
	setupChannelModelFailureTest(t)
	guarded := createGuardChannel(t, "guarded", "default", "model-a,model-b", 2)
	createGuardChannel(t, "backup", "default", "model-a", 0)

	channelError := types.ChannelError{ChannelId: guarded.Id}
	c := newModelFailureContext(guarded.Id, "model-a")
	TrackChannelModelFailure(c, channelError, upstreamError(502, "bad gateway"))
	TrackChannelModelFailure(c, channelError, upstreamError(502, "bad gateway"))

	stored, err := model.GetChannelById(guarded.Id, true)
	require.NoError(t, err)
	require.Equal(t, "model-b", stored.Models)

	runChannelModelFailureRestoreOnce()
	stored, err = model.GetChannelById(guarded.Id, true)
	require.NoError(t, err)
	assert.Equal(t, "model-b", stored.Models, "a model is not restored before its cooldown ends")

	settings := stored.GetSetting()
	require.Len(t, settings.ModelFailureRemovals, 1)
	settings.ModelFailureRemovals[0].RestoreAt = common.GetTimestamp() - 1
	stored.SetSetting(settings)
	require.NoError(t, model.DB.Model(stored).Select("setting").Updates(stored).Error)

	runChannelModelFailureRestoreOnce()

	stored, err = model.GetChannelById(guarded.Id, true)
	require.NoError(t, err)
	assert.Equal(t, "model-b,model-a", stored.Models, "the model comes back after the cooldown")
	assert.Empty(t, stored.GetSetting().ModelFailureRemovals)
}

func TestManualRestoreEndpointHelperRestoresImmediately(t *testing.T) {
	setupChannelModelFailureTest(t)
	guarded := createGuardChannel(t, "guarded", "default", "model-a", 2)
	createGuardChannel(t, "backup", "default", "model-a", 0)

	channelError := types.ChannelError{ChannelId: guarded.Id}
	c := newModelFailureContext(guarded.Id, "model-a")
	TrackChannelModelFailure(c, channelError, upstreamError(502, "bad gateway"))
	TrackChannelModelFailure(c, channelError, upstreamError(502, "bad gateway"))

	channel, restored, err := model.RestoreChannelModel(guarded.Id, "model-a")
	require.NoError(t, err)
	require.True(t, restored)
	assert.Equal(t, "model-a", channel.Models)
	ResetChannelModelFailure(guarded.Id, "model-a")

	abilities := model.GetAllEnableAbilities()
	offered := 0
	for _, ability := range abilities {
		if ability.ChannelId == guarded.Id && ability.Model == "model-a" {
			offered++
		}
	}
	assert.Equal(t, 1, offered, "restoring a model re-creates its routing entry")

	_, restored, err = model.RestoreChannelModel(guarded.Id, "model-a")
	require.NoError(t, err)
	assert.False(t, restored, "restoring a model that was never removed is a no-op")
}

func TestMergeChannelModelFailureRemovalsKeepsPendingRestores(t *testing.T) {
	existing := `{"model_failure_removal_enabled":true,"model_failure_removals":[{"model":"gpt-5","failure_count":3,"restore_at":1793540468}]}`
	incoming := `{"proxy":"http://127.0.0.1:8080"}`

	merged := model.MergeChannelModelFailureRemovals(&incoming, &existing)
	require.NotNil(t, merged)
	settings := dto.ChannelSettings{}
	require.NoError(t, common.Unmarshal([]byte(*merged), &settings))
	require.Len(t, settings.ModelFailureRemovals, 1)
	assert.Equal(t, "gpt-5", settings.ModelFailureRemovals[0].Model)
	assert.Equal(t, "http://127.0.0.1:8080", settings.Proxy, "other settings still come from the client")

	// Only the restore path clears a record: an update that omits or empties the
	// list keeps the guard's bookkeeping intact.
	explicit := `{"model_failure_removals":[]}`
	kept := model.MergeChannelModelFailureRemovals(&explicit, &existing)
	keptSettings := dto.ChannelSettings{}
	require.NoError(t, common.Unmarshal([]byte(*kept), &keptSettings))
	assert.Len(t, keptSettings.ModelFailureRemovals, 1)

	empty := ""
	require.NotNil(t, model.MergeChannelModelFailureRemovals(&empty, &existing))
}
