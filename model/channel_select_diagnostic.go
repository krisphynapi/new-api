package model

import (
	"slices"
	"strconv"
	"strings"
	"time"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/constant"
	"github.com/QuantumNous/new-api/dto"
	"github.com/QuantumNous/new-api/pkg/jsplugin"
	kitdto "github.com/QuantumNous/new-api/relaykit/dto"
	"github.com/QuantumNous/new-api/setting/ratio_setting"
)

const (
	channelSelectDiagnosticMaxGroups    = 8
	channelSelectDiagnosticMaxAbilities = 16
	channelSelectDiagnosticMaxIDs       = 12
	channelSelectDiagnosticQueryGroups  = 32
)

// ChannelSelectDiagnostic is emitted only when routing found no channel. It
// contains routing metadata and channel IDs, never credentials or filter values.
type ChannelSelectDiagnostic struct {
	Event                      string                           `json:"event"`
	Groups                     []string                         `json:"groups"`
	Model                      string                           `json:"model"`
	NormalizedModel            string                           `json:"normalized_model"`
	Retry                      int                              `json:"retry"`
	FilterKinds                []dto.ChannelFilterKind          `json:"filter_kinds"`
	FilterCounts               map[dto.ChannelFilterKind]int    `json:"filter_counts"`
	AbilityGroups              []string                         `json:"ability_groups"`
	AbilityModels              []string                         `json:"ability_models"`
	Abilities                  []ChannelSelectAbilityDiagnostic `json:"abilities"`
	CacheIDs                   []int                            `json:"cache_ids"`
	CacheMissingIDs            []int                            `json:"cache_missing_ids"`
	CacheStaleIDs              []int                            `json:"cache_stale_ids"`
	DisabledIDs                []int                            `json:"disabled_ids"`
	CoolingDownIDs             []int                            `json:"cooling_down_ids"`
	RetryExcludedIDs           []int                            `json:"retry_excluded_ids"`
	FilterRejectedIDs          []int                            `json:"filter_rejected_ids"`
	HasRequestedGroupAbilities bool                             `json:"has_requested_group_abilities"`
	HasRequestedModelAbilities bool                             `json:"has_requested_model_abilities"`
	HasRequestedScopeAbilities bool                             `json:"has_requested_scope_abilities"`
	CacheMissing               bool                             `json:"cache_missing"`
	CacheEmpty                 bool                             `json:"cache_empty"`
	CacheComparisonIncomplete  bool                             `json:"cache_comparison_incomplete"`
	DatabaseQueryFailed        bool                             `json:"database_query_failed"`
	Truncated                  bool                             `json:"truncated"`
}

type ChannelSelectAbilityDiagnostic struct {
	Group            string                `json:"group"`
	Model            string                `json:"model"`
	ChannelID        int                   `json:"channel_id"`
	InRequestedGroup bool                  `json:"in_requested_group"`
	ModelMatches     bool                  `json:"model_matches"`
	AbilityEnabled   bool                  `json:"ability_enabled"`
	ChannelExists    bool                  `json:"channel_exists"`
	ChannelStatus    int                   `json:"channel_status"`
	Cached           bool                  `json:"cached"`
	RetryExcluded    bool                  `json:"retry_excluded"`
	CoolingDown      bool                  `json:"cooling_down"`
	FilterRejectedBy dto.ChannelFilterKind `json:"filter_rejected_by,omitempty"`
}

// DiagnoseChannelSelection compares an exhausted routing lookup with persisted
// abilities and channel status. It is called only from a no-channel path.
func DiagnoseChannelSelection(groups []string, modelName string, retry int, filters []dto.ChannelFilter, excluded map[int]bool, now time.Time) (ChannelSelectDiagnostic, error) {
	diagnostic := ChannelSelectDiagnostic{
		Event:           "channel_selection_no_candidate",
		Model:           boundedDiagnosticString(modelName, 96),
		NormalizedModel: boundedDiagnosticString(ratio_setting.RoutingMatchModelName(modelName), 96),
		Retry:           retry,
		FilterCounts:    make(map[dto.ChannelFilterKind]int),
		CacheEmpty:      true,
	}
	if DB == nil {
		diagnostic.DatabaseQueryFailed = true
		return diagnostic, nil
	}

	requestedGroups := make([]string, 0, min(len(groups), channelSelectDiagnosticQueryGroups))
	groupSet := make(map[string]struct{}, min(len(groups), channelSelectDiagnosticQueryGroups))
	for _, group := range groups {
		if _, exists := groupSet[group]; exists {
			continue
		}
		if len(requestedGroups) == channelSelectDiagnosticQueryGroups {
			diagnostic.Truncated = true
			break
		}
		groupSet[group] = struct{}{}
		requestedGroups = append(requestedGroups, group)
		if len(diagnostic.Groups) < channelSelectDiagnosticMaxGroups {
			diagnostic.Groups = append(diagnostic.Groups, boundedDiagnosticString(group, 48))
		} else {
			diagnostic.Truncated = true
		}
	}
	for _, filter := range filters {
		kind := diagnosticFilterKind(filter.Kind)
		if _, exists := diagnostic.FilterCounts[kind]; !exists && len(diagnostic.FilterCounts) == 16 {
			diagnostic.Truncated = true
			continue
		}
		diagnostic.FilterCounts[kind]++
	}
	diagnostic.FilterKinds = make([]dto.ChannelFilterKind, 0, len(diagnostic.FilterCounts))
	for kind := range diagnostic.FilterCounts {
		diagnostic.FilterKinds = append(diagnostic.FilterKinds, kind)
	}
	slices.Sort(diagnostic.FilterKinds)
	if len(requestedGroups) == 0 {
		return diagnostic, nil
	}

	names := []string{modelName}
	normalized := ratio_setting.RoutingMatchModelName(modelName)
	if normalized != "" && normalized != modelName {
		names = append(names, normalized)
	}
	requestedNames := make(map[string]struct{}, len(names))
	for _, name := range names {
		requestedNames[name] = struct{}{}
	}

	var groupAbilityCount, modelAbilityCount, scopeAbilityCount int64
	if err := DB.Model(&Ability{}).Where(commonGroupCol+" IN ?", requestedGroups).Count(&groupAbilityCount).Error; err != nil {
		return diagnostic, err
	}
	if err := DB.Model(&Ability{}).Where("model IN ?", names).Count(&modelAbilityCount).Error; err != nil {
		return diagnostic, err
	}
	if err := DB.Model(&Ability{}).Where(commonGroupCol+" IN ? AND model IN ?", requestedGroups, names).Count(&scopeAbilityCount).Error; err != nil {
		return diagnostic, err
	}
	diagnostic.HasRequestedGroupAbilities = groupAbilityCount > 0
	diagnostic.HasRequestedModelAbilities = modelAbilityCount > 0
	diagnostic.HasRequestedScopeAbilities = scopeAbilityCount > 0

	// These two bounded lists make group and model mismatches understandable
	// while the count checks above remain exact, even when the lists truncate.
	var abilityGroups, abilityModels []string
	if err := DB.Model(&Ability{}).Distinct(commonGroupCol).Where("model IN ?", names).Order(commonGroupCol+" ASC").Limit(channelSelectDiagnosticMaxGroups+1).Pluck(commonGroupCol, &abilityGroups).Error; err != nil {
		return diagnostic, err
	}
	if err := DB.Model(&Ability{}).Distinct("model").Where(commonGroupCol+" IN ?", requestedGroups).Order("model ASC").Limit(channelSelectDiagnosticMaxGroups+1).Pluck("model", &abilityModels).Error; err != nil {
		return diagnostic, err
	}
	if len(abilityGroups) > channelSelectDiagnosticMaxGroups || len(abilityModels) > channelSelectDiagnosticMaxGroups {
		diagnostic.Truncated = true
	}
	for _, group := range abilityGroups[:min(len(abilityGroups), channelSelectDiagnosticMaxGroups)] {
		diagnostic.AbilityGroups = append(diagnostic.AbilityGroups, boundedDiagnosticString(group, 48))
	}
	for _, name := range abilityModels[:min(len(abilityModels), channelSelectDiagnosticMaxGroups)] {
		diagnostic.AbilityModels = append(diagnostic.AbilityModels, boundedDiagnosticString(name, 96))
	}

	type abilityRow struct {
		Group     string `gorm:"column:ability_group"`
		Model     string `gorm:"column:ability_model"`
		ChannelID int    `gorm:"column:channel_id"`
		Enabled   bool   `gorm:"column:ability_enabled"`
	}
	const queryAbilityLimit = 65
	var rows []abilityRow
	if err := DB.Model(&Ability{}).
		Select(commonGroupCol+" AS ability_group, model AS ability_model, channel_id, enabled AS ability_enabled").
		Where(commonGroupCol+" IN ? AND model IN ?", requestedGroups, names).
		Order(commonGroupCol + " ASC, model ASC, channel_id ASC").
		Limit(queryAbilityLimit).Find(&rows).Error; err != nil {
		return diagnostic, err
	}
	if len(rows) == queryAbilityLimit {
		diagnostic.Truncated = true
		diagnostic.CacheComparisonIncomplete = true
	}

	channelIDs := make([]int, 0, len(rows))
	for _, row := range rows {
		if !slices.Contains(channelIDs, row.ChannelID) {
			channelIDs = append(channelIDs, row.ChannelID)
		}
	}
	type channelStatusRow struct {
		ID     int `gorm:"column:id"`
		Status int `gorm:"column:status"`
	}
	statuses := make(map[int]int, len(channelIDs))
	if len(channelIDs) > 0 {
		var statusRows []channelStatusRow
		if err := DB.Model(&Channel{}).Select("id, status").Where("id IN ?", channelIDs).Find(&statusRows).Error; err != nil {
			return diagnostic, err
		}
		for _, row := range statusRows {
			statuses[row.ID] = row.Status
		}
	}

	channelSyncLock.RLock()
	for _, group := range requestedGroups {
		for _, name := range names {
			ids := group2model2channels[group][name]
			if len(ids) != 0 {
				diagnostic.CacheEmpty = false
			}
			for _, id := range ids {
				diagnostic.CacheIDs = appendDiagnosticID(diagnostic.CacheIDs, id, &diagnostic.Truncated)
			}
		}
	}
	for _, row := range rows {
		_, inRequestedGroup := groupSet[row.Group]
		_, modelMatches := requestedNames[row.Model]
		status, channelExists := statuses[row.ChannelID]
		isEnabled := row.Enabled && channelExists && status == common.ChannelStatusEnabled
		cached := channelInRoutingCacheLocked(row.Group, row.Model, row.ChannelID)
		channel := channelsIDM[row.ChannelID]
		filterRejectedBy := dto.ChannelFilterKind("")
		if channel != nil {
			if ok, kind := channelSatisfiesDiagnosticFilters(channel, modelName, filters); !ok {
				filterRejectedBy = diagnosticFilterKind(kind)
			}
		}
		coolingDown := GetChannelHealthSnapshot(row.ChannelID, now).CoolingDown
		strategyExcludes := StrategyForGroup(row.Group) == StrategySmart && excluded[row.ChannelID]
		if len(diagnostic.Abilities) < channelSelectDiagnosticMaxAbilities {
			diagnostic.Abilities = append(diagnostic.Abilities, ChannelSelectAbilityDiagnostic{
				Group:            boundedDiagnosticString(row.Group, 48),
				Model:            boundedDiagnosticString(row.Model, 96),
				ChannelID:        row.ChannelID,
				InRequestedGroup: inRequestedGroup,
				ModelMatches:     modelMatches,
				AbilityEnabled:   row.Enabled,
				ChannelExists:    channelExists,
				ChannelStatus:    status,
				Cached:           cached,
				RetryExcluded:    strategyExcludes,
				CoolingDown:      coolingDown,
				FilterRejectedBy: filterRejectedBy,
			})
		} else {
			diagnostic.Truncated = true
		}
		if !row.Enabled || !channelExists || status != common.ChannelStatusEnabled {
			diagnostic.DisabledIDs = appendDiagnosticID(diagnostic.DisabledIDs, row.ChannelID, &diagnostic.Truncated)
		}
		if coolingDown {
			diagnostic.CoolingDownIDs = appendDiagnosticID(diagnostic.CoolingDownIDs, row.ChannelID, &diagnostic.Truncated)
		}
		if strategyExcludes {
			diagnostic.RetryExcludedIDs = appendDiagnosticID(diagnostic.RetryExcludedIDs, row.ChannelID, &diagnostic.Truncated)
		}
		if filterRejectedBy != "" {
			diagnostic.FilterRejectedIDs = appendDiagnosticID(diagnostic.FilterRejectedIDs, row.ChannelID, &diagnostic.Truncated)
		}
		if isEnabled && !cached {
			diagnostic.CacheMissing = true
			diagnostic.CacheMissingIDs = appendDiagnosticID(diagnostic.CacheMissingIDs, row.ChannelID, &diagnostic.Truncated)
		}
	}
	if !diagnostic.CacheComparisonIncomplete {
		dbScopes := make(map[string]bool, len(rows))
		for _, row := range rows {
			dbScopes[routingScopeKey(row.Group, row.Model, row.ChannelID)] = row.Enabled && statuses[row.ChannelID] == common.ChannelStatusEnabled
		}
		for _, group := range requestedGroups {
			for _, name := range names {
				for _, id := range group2model2channels[group][name] {
					if !dbScopes[routingScopeKey(group, name, id)] {
						diagnostic.CacheStaleIDs = appendDiagnosticID(diagnostic.CacheStaleIDs, id, &diagnostic.Truncated)
					}
				}
			}
		}
	}
	channelSyncLock.RUnlock()
	diagnostic.CacheIDs = sortUniqueDiagnosticIDs(diagnostic.CacheIDs)
	diagnostic.CacheMissingIDs = sortUniqueDiagnosticIDs(diagnostic.CacheMissingIDs)
	diagnostic.CacheStaleIDs = sortUniqueDiagnosticIDs(diagnostic.CacheStaleIDs)
	diagnostic.DisabledIDs = sortUniqueDiagnosticIDs(diagnostic.DisabledIDs)
	diagnostic.CoolingDownIDs = sortUniqueDiagnosticIDs(diagnostic.CoolingDownIDs)
	diagnostic.RetryExcludedIDs = sortUniqueDiagnosticIDs(diagnostic.RetryExcludedIDs)
	diagnostic.FilterRejectedIDs = sortUniqueDiagnosticIDs(diagnostic.FilterRejectedIDs)
	return diagnostic, nil
}

func channelInRoutingCacheLocked(group, modelName string, channelID int) bool {
	return slices.Contains(group2model2channels[group][modelName], channelID)
}

func routingScopeKey(group, modelName string, channelID int) string {
	return group + "\x00" + modelName + "\x00" + strconv.Itoa(channelID)
}

func appendDiagnosticID(ids []int, id int, truncated *bool) []int {
	if slices.Contains(ids, id) {
		return ids
	}
	if len(ids) >= channelSelectDiagnosticMaxIDs {
		*truncated = true
		return ids
	}
	return append(ids, id)
}

func sortUniqueDiagnosticIDs(ids []int) []int {
	slices.Sort(ids)
	return slices.Compact(ids)
}

func diagnosticFilterKind(kind dto.ChannelFilterKind) dto.ChannelFilterKind {
	if kind == "" {
		return ""
	}
	return dto.ChannelFilterKind(boundedDiagnosticString(string(kind), 64))
}

func boundedDiagnosticString(value string, limit int) string {
	value = strings.TrimSpace(value)
	if len(value) > limit {
		return value[:limit]
	}
	return value
}

func channelSatisfiesDiagnosticFilters(ch *Channel, modelName string, filters []dto.ChannelFilter) (bool, dto.ChannelFilterKind) {
	if ch == nil {
		return false, ""
	}
	for _, kind := range filterEvalOrder {
		for _, filter := range filters {
			if filter.Kind == kind && !channelMatchesDiagnosticFilter(ch, modelName, filter) {
				return false, kind
			}
		}
	}
	return true, ""
}

func channelMatchesDiagnosticFilter(ch *Channel, modelName string, filter dto.ChannelFilter) bool {
	setting := diagnosticChannelSettings(ch)
	otherSettings := diagnosticChannelOtherSettings(ch)
	switch filter.Kind {
	case dto.FilterRequestPath:
		if filter.RequestPath == "" || !constant.IsAdvancedCustomChannel(ch.Type) {
			return true
		}
		return otherSettings.AdvancedCustom != nil && otherSettings.AdvancedCustom.SupportsPathForModel(filter.RequestPath, modelName)
	case dto.FilterTaskPluginIdentity:
		if filter.TaskPluginKey == "" {
			return ch.Type != constant.ChannelTypeTaskPlugin || diagnosticProviderChannelServes(ch, otherSettings, filter.RequestPath, modelName)
		}
		if ch.Type == constant.ChannelTypeTaskPlugin || ch.Type == constant.ChannelTypeNewAPI {
			return setting.BindsTaskPlugin(filter.TaskPluginKey) || slices.ContainsFunc(filter.TaskPluginKeys, setting.BindsTaskPlugin)
		}
		return slices.Contains(filter.TaskPluginChannelTypes, ch.Type)
	case dto.FilterTaskPluginEndpoint:
		pluginChannel := slices.Contains(filter.TaskPluginChannelTypes, ch.Type)
		if ch.Type == constant.ChannelTypeTaskPlugin || ch.Type == constant.ChannelTypeNewAPI {
			pluginChannel = slices.ContainsFunc(filter.TaskPluginKeys, setting.BindsTaskPlugin)
		}
		relayChannel := ch.Type != constant.ChannelTypeTaskPlugin || diagnosticProviderChannelServes(ch, otherSettings, filter.RequestPath, modelName)
		if filter.TaskPluginRelayOnly {
			return relayChannel && !pluginChannel
		}
		return relayChannel || pluginChannel
	case dto.FilterResponsesWebSocket:
		if !setting.ResponsesWebSocketEnabled {
			return false
		}
		switch ch.Type {
		case constant.ChannelTypeOpenAI, constant.ChannelTypeAzure, constant.ChannelTypeCodex, constant.ChannelTypeSub2API, constant.ChannelTypeNewAPI:
			return true
		case constant.ChannelTypeAdvancedCustom:
			if otherSettings.AdvancedCustom == nil {
				return false
			}
			route, ok := otherSettings.AdvancedCustom.MatchPathForModel("/v1/responses", modelName)
			return ok && route.IsNative()
		case constant.ChannelTypeTaskPlugin:
			plugin, ok := jsplugin.DefaultRegistry.Get(setting.TaskPluginKey)
			return ok && plugin.Meta.ChannelServesResponsesWebSocket(otherSettings.PluginRoutes, modelName)
		default:
			return false
		}
	default:
		return true
	}
}

func diagnosticChannelSettings(ch *Channel) kitdto.ChannelSettings {
	var setting kitdto.ChannelSettings
	if ch.Setting != nil && *ch.Setting != "" {
		_ = common.Unmarshal([]byte(*ch.Setting), &setting)
	}
	return setting
}

func diagnosticChannelOtherSettings(ch *Channel) kitdto.ChannelOtherSettings {
	var settings kitdto.ChannelOtherSettings
	if ch.OtherSettings != "" {
		_ = common.UnmarshalJsonStr(ch.OtherSettings, &settings)
	}
	if preset := common.GetAdvancedCustomPreset(ch.Type); preset != nil {
		settings.AdvancedCustom = preset
	}
	return settings
}

func diagnosticProviderChannelServes(ch *Channel, settings kitdto.ChannelOtherSettings, requestPath, modelName string) bool {
	if ch.Type != constant.ChannelTypeTaskPlugin || requestPath == "" {
		return false
	}
	plugin, ok := jsplugin.DefaultRegistry.Get(diagnosticChannelSettings(ch).TaskPluginKey)
	if !ok || !plugin.Meta.HasProviderPart() {
		return false
	}
	_, ok = plugin.Meta.ChannelRelayRoute(settings.PluginRoutes, requestPath, modelName)
	return ok
}
