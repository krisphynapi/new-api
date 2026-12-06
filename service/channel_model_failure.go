package service

import (
	"context"
	"fmt"
	"strings"
	"sync"
	"sync/atomic"
	"time"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/constant"
	"github.com/QuantumNous/new-api/logger"
	"github.com/QuantumNous/new-api/model"
	"github.com/QuantumNous/new-api/relaykit/dto"
	"github.com/QuantumNous/new-api/relaykit/types"

	"github.com/bytedance/gopkg/util/gopool"
	"github.com/gin-gonic/gin"
)

// The model failure guard removes a single model from one channel once that
// model keeps failing there, so the same model served by the group's other
// channels keeps working. Consecutive failures are tracked in memory: losing
// them on restart only delays a removal, never causes one.

type channelModelFailureKey struct {
	ChannelId int
	Model     string
}

var channelModelFailureCounters = struct {
	mu     sync.Mutex
	counts map[channelModelFailureKey]int
}{
	counts: make(map[channelModelFailureKey]int),
}

const channelModelFailureRestoreTickInterval = time.Minute

var (
	channelModelFailureRestoreOnce    sync.Once
	channelModelFailureRestoreRunning atomic.Bool
)

// modelFailureKeywords mark upstream errors that mean the model itself cannot
// be served by this channel, as opposed to a request the caller got wrong.
var modelFailureKeywords = []string{
	"model not found",
	"model_not_found",
	"no such model",
	"does not exist",
	"invalid model",
	"not supported",
	"model not support",
	"unsupported model",
	"not supported model",
	"模型不存在",
	"模型不可用",
	"不支持该模型",
}

// IsChannelModelFailure reports whether the error should count towards removing
// the model from the channel. Caller errors, quota problems, rate limits and
// local conversion failures never count; otherwise one bad request or one burst
// of 429s would strip a healthy model.
func IsChannelModelFailure(err *types.NewAPIError) bool {
	if err == nil {
		return false
	}
	if types.IsChannelError(err) {
		return true
	}
	if types.IsSkipRetryError(err) {
		return false
	}
	switch err.StatusCode {
	case 408, 500, 502, 503, 504, 529:
		return true
	case 400, 404, 422:
		message := strings.ToLower(err.Error())
		for _, keyword := range modelFailureKeywords {
			if strings.Contains(message, keyword) {
				return true
			}
		}
	}
	return false
}

func incrementChannelModelFailure(channelId int, modelName string) int {
	key := channelModelFailureKey{ChannelId: channelId, Model: modelName}
	channelModelFailureCounters.mu.Lock()
	defer channelModelFailureCounters.mu.Unlock()
	channelModelFailureCounters.counts[key]++
	return channelModelFailureCounters.counts[key]
}

// ResetChannelModelFailure drops the consecutive failure counter of one
// channel/model pair. It is used by the manual restore endpoint.
func ResetChannelModelFailure(channelId int, modelName string) {
	resetChannelModelFailure(channelId, modelName)
}

func resetChannelModelFailure(channelId int, modelName string) {
	key := channelModelFailureKey{ChannelId: channelId, Model: modelName}
	channelModelFailureCounters.mu.Lock()
	defer channelModelFailureCounters.mu.Unlock()
	delete(channelModelFailureCounters.counts, key)
}

func channelModelFailureCount(channelId int, modelName string) int {
	key := channelModelFailureKey{ChannelId: channelId, Model: modelName}
	channelModelFailureCounters.mu.Lock()
	defer channelModelFailureCounters.mu.Unlock()
	return channelModelFailureCounters.counts[key]
}

// groupHasOtherProvider reports whether every group of the channel still has
// another enabled channel serving the model. The model list is channel wide, so
// removing it costs every group the channel belongs to; the last provider is
// never removed.
func groupHasOtherProvider(channel *model.Channel, modelName string) bool {
	groups := strings.Split(channel.Group, ",")
	checked := 0
	for _, group := range groups {
		group = strings.TrimSpace(group)
		if group == "" {
			continue
		}
		checked++
		others, err := model.CountEnabledChannelsForModel(group, modelName, channel.Id)
		if err != nil {
			logger.LogWarn(context.Background(), fmt.Sprintf("model failure guard: cannot count channels for group %s model %s: %v", group, modelName, err))
			return false
		}
		if others == 0 {
			return false
		}
	}
	return checked > 0
}

// TrackChannelModelFailure counts one channel-side failure of the requested
// model and removes the model from the channel once the configured threshold is
// reached and another channel still serves it.
func TrackChannelModelFailure(c *gin.Context, channelError types.ChannelError, err *types.NewAPIError) {
	if c == nil || channelError.ChannelId <= 0 || !IsChannelModelFailure(err) {
		return
	}
	modelName := common.GetContextKeyString(c, constant.ContextKeyOriginalModel)
	if modelName == "" {
		return
	}
	channel, channelErr := model.CacheGetChannel(channelError.ChannelId)
	if channelErr != nil || channel == nil {
		return
	}
	settings := channel.GetSetting()
	if !settings.ModelFailureRemovalEnabled {
		return
	}

	threshold := settings.EffectiveModelFailureThreshold()
	count := incrementChannelModelFailure(channel.Id, modelName)
	if count < threshold {
		return
	}
	if !groupHasOtherProvider(channel, modelName) {
		logger.LogWarn(c, fmt.Sprintf("model failure guard skipped channel #%d model %s after %d failures: no other channel serves it", channel.Id, modelName, count))
		resetChannelModelFailure(channel.Id, modelName)
		return
	}

	reason := fmt.Sprintf("http %d %s", err.StatusCode, err.GetErrorCode())
	restoreAt := common.GetTimestamp() + int64(dto.ModelFailureRestoreCooldown.Seconds())
	updated, removed, removeErr := model.RemoveChannelModel(channel.Id, modelName, count, reason, restoreAt)
	if removeErr != nil {
		logger.LogError(c, fmt.Sprintf("model failure guard failed to remove channel #%d model %s: %v", channel.Id, modelName, removeErr))
		resetChannelModelFailure(channel.Id, modelName)
		return
	}
	resetChannelModelFailure(channel.Id, modelName)
	if !removed {
		return
	}
	logger.LogInfo(c, fmt.Sprintf("model failure guard removed channel #%d model %s after %d consecutive failures, restores at %d", updated.Id, modelName, count, restoreAt))
	model.RecordLog(0, model.LogTypeManage, common.NewMessage(fmt.Sprintf("渠道 #%d（%s）模型 %s 连续失败 %d 次，已自动从该渠道移除该模型，%d 分钟后自动恢复", updated.Id, updated.Name, modelName, count, int(dto.ModelFailureRestoreCooldown.Minutes()))))
}

// ResetChannelModelFailureForRequest clears the consecutive failure counter of
// the model that just succeeded on the serving channel.
func ResetChannelModelFailureForRequest(c *gin.Context) {
	if c == nil {
		return
	}
	channelId := c.GetInt("channel_id")
	if channelId <= 0 {
		return
	}
	modelName := common.GetContextKeyString(c, constant.ContextKeyOriginalModel)
	if modelName == "" {
		return
	}
	if channelModelFailureCount(channelId, modelName) == 0 {
		return
	}
	resetChannelModelFailure(channelId, modelName)
}

// StartChannelModelFailureRestoreTask periodically restores models whose
// cooldown expired. Removal records live on the channel itself, so a restart
// resumes the schedule.
func StartChannelModelFailureRestoreTask() {
	channelModelFailureRestoreOnce.Do(func() {
		if !common.IsMasterNode {
			return
		}
		gopool.Go(func() {
			logger.LogInfo(context.Background(), fmt.Sprintf("channel model failure restore task started: tick=%s", channelModelFailureRestoreTickInterval))
			ticker := time.NewTicker(channelModelFailureRestoreTickInterval)
			defer ticker.Stop()

			runChannelModelFailureRestoreOnce()
			for range ticker.C {
				runChannelModelFailureRestoreOnce()
			}
		})
	})
}

func runChannelModelFailureRestoreOnce() {
	if !channelModelFailureRestoreRunning.CompareAndSwap(false, true) {
		return
	}
	defer channelModelFailureRestoreRunning.Store(false)

	ctx := context.Background()
	channels, err := model.GetChannelsWithModelFailureRemovals()
	if err != nil {
		logger.LogWarn(ctx, fmt.Sprintf("channel model failure restore: cannot list channels: %v", err))
		return
	}
	now := common.GetTimestamp()
	restored := 0
	for _, channel := range channels {
		for _, removal := range channel.GetSetting().ModelFailureRemovals {
			if removal.RestoreAt > now {
				continue
			}
			updated, wasRestored, restoreErr := model.RestoreChannelModel(channel.Id, removal.Model)
			if restoreErr != nil {
				logger.LogWarn(ctx, fmt.Sprintf("channel model failure restore: channel #%d model %s: %v", channel.Id, removal.Model, restoreErr))
				continue
			}
			if !wasRestored {
				continue
			}
			restored++
			resetChannelModelFailure(channel.Id, removal.Model)
			logger.LogInfo(ctx, fmt.Sprintf("channel model failure restore: channel #%d model %s back after cooldown", updated.Id, removal.Model))
			model.RecordLog(0, model.LogTypeManage, common.NewMessage(fmt.Sprintf("渠道 #%d（%s）模型 %s 冷却结束，已自动恢复到该渠道", updated.Id, updated.Name, removal.Model)))
		}
	}
	if restored > 0 {
		logger.LogInfo(ctx, fmt.Sprintf("channel model failure restore: restored %d models", restored))
	}
}
