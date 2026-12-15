package model

import (
	"errors"
	"fmt"
	"slices"
	"sort"
	"sync"
	"time"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/constant"
	"github.com/QuantumNous/new-api/dto"
	"github.com/QuantumNous/new-api/logger"
	kitdto "github.com/QuantumNous/new-api/relaykit/dto"
	"github.com/QuantumNous/new-api/setting/ratio_setting"
)

var group2model2channels map[string]map[string][]int // enabled channel
var channelsIDM map[int]*Channel                     // all channels include disabled
var channel2abilityScopes map[int][]channelAbilityScope

type channelAbilityScope struct {
	group   string
	model   string
	enabled bool
}

// channel2advancedCustomConfig caches parsed Advanced Custom (type 58) configs so
// path-aware selection avoids re-parsing JSON per request. Refreshed on full sync.
var channel2advancedCustomConfig map[int]*kitdto.AdvancedCustomConfig
var channelSyncLock sync.RWMutex

// channelCacheReloadLock runs one channel cache reload at a time, so a reload
// that read the database earlier never publishes over a later one.
var channelCacheReloadLock sync.Mutex

func InitChannelCache() {
	channelCacheReloadLock.Lock()
	defer channelCacheReloadLock.Unlock()
	if !common.MemoryCacheEnabled {
		InvalidatePricingCache()
		rebuildTaskAliasView()
		return
	}
	// Keep a reload from publishing a database snapshot read before an in-flight
	// status transition finished persisting its channel and ability rows.
	channelStatusLock.Lock()
	defer channelStatusLock.Unlock()
	newChannelId2channel := make(map[int]*Channel)
	newChannel2abilityScopes := make(map[int][]channelAbilityScope)
	newChannel2advancedCustomConfig := make(map[int]*kitdto.AdvancedCustomConfig)
	var channels []*Channel
	DB.Find(&channels)
	for _, channel := range channels {
		newChannelId2channel[channel.Id] = channel
		if channel.Type == constant.ChannelTypeAdvancedCustom {
			if config := channel.GetOtherSettings().AdvancedCustom; config != nil {
				newChannel2advancedCustomConfig[channel.Id] = config
			}
		}
	}
	var abilities []*Ability
	DB.Find(&abilities)
	newGroup2model2channels := make(map[string]map[string][]int)
	for _, ability := range abilities {
		channel, ok := newChannelId2channel[ability.ChannelId]
		if !ok || channel == nil {
			continue
		}
		scope := channelAbilityScope{group: ability.Group, model: ability.Model, enabled: ability.Enabled}
		newChannel2abilityScopes[ability.ChannelId] = append(newChannel2abilityScopes[ability.ChannelId], scope)
		model2channels, ok := newGroup2model2channels[ability.Group]
		if !ok {
			model2channels = make(map[string][]int)
			newGroup2model2channels[ability.Group] = model2channels
		}
		channels := model2channels[ability.Model]
		if channels == nil {
			channels = make([]int, 0)
			model2channels[ability.Model] = channels
		}
		if ability.Enabled && channel.Status == common.ChannelStatusEnabled && !slices.Contains(channels, ability.ChannelId) {
			model2channels[ability.Model] = append(channels, ability.ChannelId)
		}
	}

	// sort by priority
	for group, model2channels := range newGroup2model2channels {
		for model, channels := range model2channels {
			sort.SliceStable(channels, func(i, j int) bool {
				left, right := newChannelId2channel[channels[i]], newChannelId2channel[channels[j]]
				if left.GetPriority() == right.GetPriority() {
					return left.Id < right.Id
				}
				return left.GetPriority() > right.GetPriority()
			})
			newGroup2model2channels[group][model] = channels
		}
	}

	channelSyncLock.Lock()
	group2model2channels = newGroup2model2channels
	channel2abilityScopes = newChannel2abilityScopes
	//channelsIDM = newChannelId2channel
	for i, channel := range newChannelId2channel {
		if channel.ChannelInfo.IsMultiKey {
			channel.Keys = channel.GetKeys()
			if channel.ChannelInfo.MultiKeyMode == constant.MultiKeyModePolling {
				if oldChannel, ok := channelsIDM[i]; ok {
					// 存在旧的渠道，如果是多key且轮询，保留轮询索引信息
					if oldChannel.ChannelInfo.IsMultiKey && oldChannel.ChannelInfo.MultiKeyMode == constant.MultiKeyModePolling {
						channel.ChannelInfo.MultiKeyPollingIndex = oldChannel.ChannelInfo.MultiKeyPollingIndex
					}
				}
			}
		}
	}
	channelsIDM = newChannelId2channel
	channel2advancedCustomConfig = newChannel2advancedCustomConfig
	channelSyncLock.Unlock()
	// Lock ordering: InvalidatePricingCache acquires updatePricingLock, and
	// GetPricing (holding updatePricingLock) nests channelSyncLock.RLock via
	// loadPricingAdvancedCustomConfigs. channelSyncLock MUST be released before
	// invalidating the pricing cache, otherwise the reversed order deadlocks.
	InvalidatePricingCache()
	rebuildTaskAliasView()
	common.SysLog(common.LogText("channels synced from database"))
}

func SyncChannelCache(frequency int) {
	for {
		time.Sleep(time.Duration(frequency) * time.Second)
		common.SysLog(common.LogText("syncing channels from database"))
		InitChannelCache()
	}
}

// GetChannelsByGroupAndModel 返回某分组下某模型的**全部启用渠道**，按优先级从高到低。
//
// 与 GetRandomSatisfiedChannel 的区别：那个按权重随机挑一个（线上分流用），
// 这个把所有候选都列出来。模型监控测活要的是「这个模型的上游到底通不通」，
// 随机挑到一条欠费渠道就报失败会误导用户，所以需要按优先级逐个试。
//
// 内存缓存未启用时返回 nil，调用方回退到 GetRandomSatisfiedChannel。
func GetChannelsByGroupAndModel(group string, model string) []*Channel {
	if !common.MemoryCacheEnabled {
		return nil
	}
	channelSyncLock.RLock()
	defer channelSyncLock.RUnlock()

	ids := group2model2channels[group][model]
	if len(ids) == 0 {
		normalized := ratio_setting.RoutingMatchModelName(model)
		if normalized != model {
			ids = group2model2channels[group][normalized]
		}
	}
	out := make([]*Channel, 0, len(ids))
	for _, id := range ids {
		if ch, ok := channelsIDM[id]; ok && ch != nil && ch.Status == common.ChannelStatusEnabled {
			out = append(out, ch)
		}
	}
	return out
}

func GetRandomSatisfiedChannel(
	group string,
	model string,
	retry int,
	filters []dto.ChannelFilter,
) (*Channel, error) {
	return GetRandomSatisfiedChannelEx(group, model, retry, filters, nil)
}

// GetRandomSatisfiedChannelEx 在 GetRandomSatisfiedChannel 基础上支持排除渠道集合
// （智能路由的重试：排除本次请求已尝试过的渠道）。
func GetRandomSatisfiedChannelEx(
	group string,
	model string,
	retry int,
	filters []dto.ChannelFilter,
	exclude map[int]bool,
) (*Channel, error) {
	// if memory cache is disabled, get channel directly from database
	if !common.MemoryCacheEnabled {
		return GetChannel(group, model, retry, filters)
	}

	channelSyncLock.RLock()
	defer channelSyncLock.RUnlock()

	// First, try to find channels with the exact model name.
	channels, _ := filterCandidateIDs(group2model2channels[group][model], model, filters)

	// If no channels found, try to find channels with the normalized model name.
	if len(channels) == 0 {
		normalizedModel := ratio_setting.RoutingMatchModelName(model)
		channels, _ = filterCandidateIDs(group2model2channels[group][normalizedModel], model, filters)
	}

	if len(channels) == 0 {
		return nil, nil
	}

	if len(channels) == 1 {
		if exclude == nil || !exclude[channels[0]] {
			if channel, ok := channelsIDM[channels[0]]; ok {
				return channel, nil
			}
			return nil, fmt.Errorf("database consistency error: channel #%d does not exist, please contact the administrator", channels[0])
		}
		return nil, nil
	}

	// === 智能路由分支：无视优先级分层，对全部候选按健康分软选择 ===
	if StrategyForGroup(group) == StrategySmart {
		targetChannels := make([]*Channel, 0, len(channels))
		for _, channelId := range channels {
			if exclude[channelId] {
				continue
			}
			channel, ok := channelsIDM[channelId]
			if !ok {
				return nil, fmt.Errorf("database consistency error: channel #%d does not exist, please contact the administrator", channelId)
			}
			targetChannels = append(targetChannels, channel)
		}
		if len(targetChannels) == 0 {
			return nil, nil
		}
		return selectSmart(targetChannels), nil
	}

	uniquePriorities := make(map[int]bool)
	for _, channelId := range channels {
		if channel, ok := channelsIDM[channelId]; ok {
			uniquePriorities[int(channel.GetPriority())] = true
		} else {
			return nil, fmt.Errorf("database consistency error: channel #%d does not exist, please contact the administrator", channelId)
		}
	}
	var sortedUniquePriorities []int
	for priority := range uniquePriorities {
		sortedUniquePriorities = append(sortedUniquePriorities, priority)
	}
	sort.Sort(sort.Reverse(sort.IntSlice(sortedUniquePriorities)))

	if retry >= len(uniquePriorities) {
		retry = len(uniquePriorities) - 1
	}
	targetPriority := int64(sortedUniquePriorities[retry])

	// get the priority for the given retry number
	var sumWeight = 0
	var targetChannels []*Channel
	for _, channelId := range channels {
		if channel, ok := channelsIDM[channelId]; ok {
			if channel.GetPriority() == targetPriority {
				sumWeight += channel.GetWeight()
				targetChannels = append(targetChannels, channel)
			}
		} else {
			return nil, fmt.Errorf("database consistency error: channel #%d does not exist, please contact the administrator", channelId)
		}
	}

	if len(targetChannels) == 0 {
		return nil, errors.New(fmt.Sprintf("no channel found, group: %s, model: %s, priority: %d", group, model, targetPriority))
	}

	// smoothing factor and adjustment
	smoothingFactor := 1
	smoothingAdjustment := 0

	if sumWeight == 0 {
		// when all channels have weight 0, set sumWeight to the number of channels and set smoothing adjustment to 100
		// each channel's effective weight = 100
		sumWeight = len(targetChannels) * 100
		smoothingAdjustment = 100
	} else if sumWeight/len(targetChannels) < 10 {
		// when the average weight is less than 10, set smoothing factor to 100
		smoothingFactor = 100
	}

	// === 同优先级层内的渠道选择改为可配置策略 ===
	// 原生行为是加权随机；现在交由 SelectChannelByStrategy 按分组生效的策略分发，
	// 默认 weighted-random 保持完全向后兼容。详见 channel_loadbalance.go
	if selected := SelectChannelByStrategy(group, targetChannels, sumWeight, smoothingFactor, smoothingAdjustment); selected != nil {
		return selected, nil
	}
	// return null if no channel is not found
	return nil, errors.New("channel not found")
}

func CacheGetChannel(id int) (*Channel, error) {
	if !common.MemoryCacheEnabled {
		return GetChannelById(id, true)
	}
	channelSyncLock.RLock()
	defer channelSyncLock.RUnlock()

	c, ok := channelsIDM[id]
	if !ok {
		return nil, fmt.Errorf("channel #%d no longer exists", id)
	}
	return c, nil
}

func CacheGetChannelInfo(id int) (*ChannelInfo, error) {
	if !common.MemoryCacheEnabled {
		channel, err := GetChannelById(id, true)
		if err != nil {
			return nil, err
		}
		return &channel.ChannelInfo, nil
	}
	channelSyncLock.RLock()
	defer channelSyncLock.RUnlock()

	c, ok := channelsIDM[id]
	if !ok {
		return nil, fmt.Errorf("channel #%d no longer exists", id)
	}
	return &c.ChannelInfo, nil
}

func CacheUpdateChannelStatus(id int, status int) {
	updateCachedChannelState(id, &status, nil, nil)
}

// CacheUpdateChannelStatusAndInfo publishes persisted status and multi-key
// state without replacing unrelated cached channel fields.
func CacheUpdateChannelStatusAndInfo(id int, status int, info ChannelInfo) {
	updateCachedChannelState(id, &status, &info, nil)
}

func CacheUpdateChannelDetails(id int, info ChannelInfo, otherInfo string) {
	updateCachedChannelState(id, nil, &info, &otherInfo)
}

// CacheUpdateChannelAbilitiesStatus publishes a persisted ability status for
// every group/model scope belonging to a channel.
func CacheUpdateChannelAbilitiesStatus(id int, enabled bool) {
	if !common.MemoryCacheEnabled {
		return
	}
	channelSyncLock.Lock()
	defer channelSyncLock.Unlock()
	for i, scope := range channel2abilityScopes[id] {
		scope.enabled = enabled
		channel2abilityScopes[id][i] = scope
		if enabled {
			if channel := channelsIDM[id]; channel != nil && channel.Status == common.ChannelStatusEnabled {
				addChannelAbilityScopeLocked(channel, scope)
			}
			continue
		}
		removeChannelAbilityScopeLocked(id, scope)
	}
}

func updateCachedChannelState(id int, status *int, info *ChannelInfo, otherInfo *string) {
	if !common.MemoryCacheEnabled {
		return
	}
	channelSyncLock.Lock()
	defer channelSyncLock.Unlock()
	if channel, ok := channelsIDM[id]; ok {
		if info != nil {
			channel.ChannelInfo = *info
		}
		if otherInfo != nil {
			channel.OtherInfo = *otherInfo
		}
		if status != nil {
			channel.Status = *status
		}
	}
	if status == nil {
		return
	}
	if *status != common.ChannelStatusEnabled {
		// delete the channel from group2model2channels
		for group, model2channels := range group2model2channels {
			for model, channels := range model2channels {
				kept := channels[:0]
				for _, channelId := range channels {
					if channelId != id {
						kept = append(kept, channelId)
					}
				}
				group2model2channels[group][model] = kept
			}
		}
		return
	}
	if channel, ok := channelsIDM[id]; ok && channel != nil {
		addChannelToRoutingCacheLocked(channel)
	}
}

// addChannelToRoutingCacheLocked restores an enabled channel within the same
// group/model scope used by InitChannelCache. The caller holds channelSyncLock.
func addChannelToRoutingCacheLocked(channel *Channel) {
	for _, scope := range channel2abilityScopes[channel.Id] {
		if scope.enabled {
			addChannelAbilityScopeLocked(channel, scope)
		}
	}
}

// addChannelAbilityScopeLocked inserts one enabled scope with the same stable
// priority ordering used by a full cache reload. The caller holds the write lock.
func addChannelAbilityScopeLocked(channel *Channel, scope channelAbilityScope) {
	if !scope.enabled || channel == nil || channel.Status != common.ChannelStatusEnabled {
		return
	}
	model2channels, ok := group2model2channels[scope.group]
	if !ok {
		return
	}
	channels, ok := model2channels[scope.model]
	if !ok || slices.Contains(channels, channel.Id) {
		return
	}
	channels = append(channels, channel.Id)
	sort.SliceStable(channels, func(i, j int) bool {
		left, right := channelsIDM[channels[i]], channelsIDM[channels[j]]
		if left.GetPriority() == right.GetPriority() {
			return left.Id < right.Id
		}
		return left.GetPriority() > right.GetPriority()
	})
	model2channels[scope.model] = channels
}

// removeChannelAbilityScopeLocked removes the channel from one routing scope.
// The caller holds the write lock.
func removeChannelAbilityScopeLocked(channelID int, scope channelAbilityScope) {
	if model2channels := group2model2channels[scope.group]; model2channels != nil {
		channels := model2channels[scope.model]
		kept := channels[:0]
		for _, id := range channels {
			if id != channelID {
				kept = append(kept, id)
			}
		}
		model2channels[scope.model] = kept
	}
}

func CacheUpdateChannel(channel *Channel) {
	if !common.MemoryCacheEnabled {
		return
	}
	channelSyncLock.Lock()
	if channel == nil {
		channelSyncLock.Unlock()
		return
	}

	if channelsIDM == nil {
		channelsIDM = make(map[int]*Channel)
	}
	if oldChannel, ok := channelsIDM[channel.Id]; ok {
		logger.LogDebug(nil, "CacheUpdateChannel before: id=%d, name=%s, status=%d, polling_index=%d", channel.Id, channel.Name, channel.Status, oldChannel.ChannelInfo.MultiKeyPollingIndex)
	}
	channelsIDM[channel.Id] = channel
	if channel2advancedCustomConfig == nil {
		channel2advancedCustomConfig = make(map[int]*kitdto.AdvancedCustomConfig)
	}
	delete(channel2advancedCustomConfig, channel.Id)
	if channel.Type == constant.ChannelTypeAdvancedCustom {
		if config := channel.GetOtherSettings().AdvancedCustom; config != nil {
			channel2advancedCustomConfig[channel.Id] = config
		}
	}
	logger.LogDebug(nil, "CacheUpdateChannel after: id=%d, name=%s, status=%d, polling_index=%d", channel.Id, channel.Name, channel.Status, channel.ChannelInfo.MultiKeyPollingIndex)
	// Lock ordering: do NOT hold channelSyncLock while calling
	// InvalidatePricingCache. GetPricing acquires updatePricingLock first and then
	// channelSyncLock.RLock (via loadPricingAdvancedCustomConfigs); acquiring
	// updatePricingLock while holding channelSyncLock would be an AB-BA deadlock.
	channelSyncLock.Unlock()
	InvalidatePricingCache()
}
