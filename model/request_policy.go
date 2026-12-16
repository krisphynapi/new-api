package model

import (
	"encoding/json"
	"fmt"
	"maps"
	"math"
	"strconv"
	"strings"
	"sync"
	"sync/atomic"

	"github.com/MoeForge/moego/regexp"
	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/setting/config"
	"github.com/QuantumNous/new-api/setting/operation_setting"
	"gorm.io/gorm"
)

// RequestPolicySnapshot is the validated read model behind the request policy
// settings API. It is rebuilt from the option map on every option write, so
// the runtime globals updated by the same write never disagree with it.
type RequestPolicySnapshot struct {
	Affinity        operation_setting.ChannelAffinitySetting
	LoadBalance     operation_setting.LoadBalanceSetting
	AutoModel       operation_setting.AutoModelSetting
	GroupRouting    map[string]GroupRoutingRule
	RetryTimes      int
	RetryCodes      []operation_setting.StatusCodeRange
	DisableCodes    []operation_setting.StatusCodeRange
	DisableKeywords []string
	AutoDisable     bool
	Options         map[string]string
}

// GroupRoutingRule controls automatic group order. Lower priorities are
// considered first. A zero weight removes the group from automatic routing.
type GroupRoutingRule struct {
	Priority int    `json:"priority"`
	Weight   uint64 `json:"weight"`
}

const (
	maxGroupRoutingPriority = 1_000_000
	maxGroupRoutingWeight   = 1_000_000_000
	maxGroupRoutingRules    = 1_000
)

var requestPolicySnapshot atomic.Pointer[RequestPolicySnapshot]
var requestPolicyOptionMutex sync.Mutex
var requestPolicyDefaults = requestPolicyDefaultOptions()

func requestPolicyDefaultOptions() map[string]string {
	defaults := make(map[string]string)
	for prefix, value := range map[string]any{
		"channel_affinity_setting.": operation_setting.GetChannelAffinitySetting(),
		"monitor_setting.":          operation_setting.GetMonitorSetting(),
		"loadbalance_setting.":      operation_setting.GetLoadBalanceSetting(),
		"auto_model_setting.":       operation_setting.GetAutoModelSetting(),
	} {
		fields, err := config.ConfigToMap(value)
		if err != nil {
			panic(err)
		}
		for field, value := range fields {
			defaults[prefix+field] = value
		}
	}
	defaults["RetryTimes"] = strconv.Itoa(common.RetryTimes)
	defaults["group_routing_setting.by_group"] = "{}"
	defaults["AutomaticRetryStatusCodes"] = operation_setting.AutomaticRetryStatusCodesToString()
	defaults["AutomaticDisableStatusCodes"] = operation_setting.AutomaticDisableStatusCodesToString()
	defaults["AutomaticDisableKeywords"] = operation_setting.AutomaticDisableKeywordsToString()
	defaults["AutomaticDisableChannelEnabled"] = strconv.FormatBool(common.AutomaticDisableChannelEnabled)
	defaults["AutomaticEnableChannelEnabled"] = strconv.FormatBool(common.AutomaticEnableChannelEnabled)
	defaults["ChannelDisableThreshold"] = strconv.FormatFloat(common.ChannelDisableThreshold, 'f', -1, 64)
	return defaults
}

func IsRequestPolicyOption(key string) bool {
	if strings.HasPrefix(key, "channel_affinity_setting.") ||
		strings.HasPrefix(key, "loadbalance_setting.") ||
		strings.HasPrefix(key, "auto_model_setting.") ||
		strings.HasPrefix(key, "group_routing_setting.") {
		return true
	}
	switch key {
	case "AutomaticEnableChannelEnabled", "ChannelDisableThreshold", "monitor_setting.auto_test_channel_enabled", "monitor_setting.auto_test_channel_minutes", "monitor_setting.channel_test_concurrency", "monitor_setting.channel_test_mode", "RetryTimes", "AutomaticRetryStatusCodes", "AutomaticDisableChannelEnabled", "AutomaticDisableStatusCodes", "AutomaticDisableKeywords":
		return true
	}
	return false
}

func CurrentRequestPolicy() *RequestPolicySnapshot {
	if snapshot := requestPolicySnapshot.Load(); snapshot != nil {
		return snapshot
	}
	// Startup and test fixtures may not have loaded options yet.
	snapshot, err := BuildRequestPolicy(nil)
	if err != nil {
		return &RequestPolicySnapshot{Options: map[string]string{}}
	}
	return snapshot
}

func BuildRequestPolicy(options map[string]string) (*RequestPolicySnapshot, error) {
	defaults := requestPolicyDefaults

	raw := make(map[string]string)
	for key, value := range defaults {
		if IsRequestPolicyOption(key) {
			raw[key] = value
		}
	}
	maps.Copy(raw, options)
	snapshot := &RequestPolicySnapshot{Options: raw}
	affinityFields := map[string]string{}
	for key, value := range raw {
		if strings.HasPrefix(key, "group_routing_setting.") && key != "group_routing_setting.by_group" {
			return nil, fmt.Errorf("unknown group routing option: %s", key)
		}
		if field, ok := strings.CutPrefix(key, "channel_affinity_setting."); ok {
			switch field {
			case "enabled", "session_mode", "switch_on_success", "keep_on_channel_disabled", "max_entries", "default_ttl_seconds", "rules":
			default:
				return nil, fmt.Errorf("unknown affinity option: %s", key)
			}
			affinityFields[field] = value
		}
	}
	// Decode through JSON so malformed scalar/array values cannot be silently ignored.
	affinityJSON := map[string]json.RawMessage{}
	for key, value := range affinityFields {
		if key == "session_mode" {
			encoded, _ := common.Marshal(value)
			affinityJSON[key] = encoded
		} else {
			affinityJSON[key] = json.RawMessage(value)
		}
	}
	encoded, err := common.Marshal(affinityJSON)
	if err != nil {
		return nil, err
	}
	if err := common.Unmarshal(encoded, &snapshot.Affinity); err != nil {
		return nil, err
	}
	if err := decodeLoadBalanceOptions(raw, &snapshot.LoadBalance); err != nil {
		return nil, err
	}
	if err := decodeAutoModelOptions(raw, &snapshot.AutoModel); err != nil {
		return nil, err
	}
	if err := decodeGroupRoutingOptions(raw, &snapshot.GroupRouting); err != nil {
		return nil, err
	}
	snapshot.RetryTimes, err = strconv.Atoi(raw["RetryTimes"])
	if err != nil || snapshot.RetryTimes < 0 || snapshot.RetryTimes == math.MaxInt {
		return nil, fmt.Errorf("retry times must be a non-negative integer with room for the initial attempt")
	}
	snapshot.AutoDisable, err = strconv.ParseBool(raw["AutomaticDisableChannelEnabled"])
	if err != nil {
		return nil, err
	}
	snapshot.RetryCodes, err = operation_setting.ParseHTTPStatusCodeRanges(raw["AutomaticRetryStatusCodes"])
	if err != nil {
		return nil, err
	}
	snapshot.DisableCodes, err = operation_setting.ParseHTTPStatusCodeRanges(raw["AutomaticDisableStatusCodes"])
	if err != nil {
		return nil, err
	}
	snapshot.DisableKeywords = strings.Split(raw["AutomaticDisableKeywords"], "\n")
	for _, key := range []string{"AutomaticEnableChannelEnabled", "monitor_setting.auto_test_channel_enabled"} {
		if _, err := strconv.ParseBool(raw[key]); err != nil {
			return nil, fmt.Errorf("invalid boolean: %s", key)
		}
	}
	if err := operation_setting.ValidateChannelTestConcurrency(raw["monitor_setting.channel_test_concurrency"]); err != nil {
		return nil, err
	}
	for _, key := range []string{"ChannelDisableThreshold", "monitor_setting.auto_test_channel_minutes"} {
		if raw[key] == "" && key == "ChannelDisableThreshold" {
			continue
		}
		value, err := strconv.ParseFloat(raw[key], 64)
		if err != nil || value < 0 || math.IsNaN(value) || math.IsInf(value, 0) {
			return nil, fmt.Errorf("invalid numeric value: %s", key)
		}
	}
	switch raw["monitor_setting.channel_test_mode"] {
	case "scheduled_all", "auto_ban_only", "passive_recovery":
	default:
		return nil, fmt.Errorf("invalid channel test mode")
	}

	if snapshot.Affinity.MaxEntries < 0 || snapshot.Affinity.DefaultTTLSeconds < 0 {
		return nil, fmt.Errorf("invalid affinity cache limits")
	}
	switch snapshot.Affinity.SessionMode {
	case "", "off", "prefer", "strict":
	default:
		return nil, fmt.Errorf("invalid global session mode")
	}
	for _, rule := range snapshot.Affinity.Rules {
		switch rule.SessionMode {
		case "", "inherit", "off", "prefer", "strict":
		default:
			return nil, fmt.Errorf("invalid session mode for rule %q", rule.Name)
		}
		patterns := append(append([]string{}, rule.ModelRegex...), rule.PathRegex...)
		if rule.ValueRegex != "" {
			patterns = append(patterns, rule.ValueRegex)
		}
		for _, pattern := range patterns {
			if _, err := regexp.Compile(pattern); err != nil {
				return nil, fmt.Errorf("rule %q: %w", rule.Name, err)
			}
		}
		if rule.TTLSeconds < 0 {
			return nil, fmt.Errorf("negative affinity TTL")
		}
	}
	return snapshot, nil
}

func decodeGroupRoutingOptions(raw map[string]string, dst *map[string]GroupRoutingRule) error {
	const key = "group_routing_setting.by_group"
	value := strings.TrimSpace(raw[key])
	if value == "" || value == "{}" {
		*dst = map[string]GroupRoutingRule{}
		return nil
	}
	var decoded map[string]struct {
		Priority *int    `json:"priority"`
		Weight   *uint64 `json:"weight"`
	}
	if err := common.Unmarshal([]byte(value), &decoded); err != nil {
		return fmt.Errorf("invalid group routing JSON: %w", err)
	}
	if len(decoded) > maxGroupRoutingRules {
		return fmt.Errorf("group routing cannot contain more than %d rules", maxGroupRoutingRules)
	}
	rules := make(map[string]GroupRoutingRule, len(decoded))
	for group, rule := range decoded {
		if strings.TrimSpace(group) == "" {
			return fmt.Errorf("group routing name cannot be empty")
		}
		if rule.Priority == nil || rule.Weight == nil {
			return fmt.Errorf("group routing priority and weight are required for %q", group)
		}
		if *rule.Priority < 0 || *rule.Priority > maxGroupRoutingPriority {
			return fmt.Errorf("invalid group routing priority for %q", group)
		}
		if *rule.Weight > maxGroupRoutingWeight {
			return fmt.Errorf("invalid group routing weight for %q", group)
		}
		rules[group] = GroupRoutingRule{Priority: *rule.Priority, Weight: *rule.Weight}
	}
	*dst = rules
	return nil
}

func optionValue(raw map[string]string, key string) string {
	value := strings.TrimSpace(raw[key])
	if len(value) >= 2 && value[0] == '"' && value[len(value)-1] == '"' {
		if unquoted, err := strconv.Unquote(value); err == nil {
			return unquoted
		}
	}
	return value
}

func optionInt(raw map[string]string, key string) (int, error) {
	value := optionValue(raw, key)
	if value == "" {
		return 0, nil
	}
	parsed, err := strconv.Atoi(value)
	if err != nil {
		return 0, fmt.Errorf("invalid integer option %s: %q", key, value)
	}
	return parsed, nil
}

func optionFloat(raw map[string]string, key string) (float64, error) {
	value := optionValue(raw, key)
	if value == "" {
		return 0, nil
	}
	parsed, err := strconv.ParseFloat(value, 64)
	if err != nil || math.IsNaN(parsed) || math.IsInf(parsed, 0) {
		return 0, fmt.Errorf("invalid numeric option %s: %q", key, value)
	}
	return parsed, nil
}

func optionBool(raw map[string]string, key string, fallback bool) (bool, error) {
	value := optionValue(raw, key)
	if value == "" {
		return fallback, nil
	}
	parsed, err := strconv.ParseBool(value)
	if err != nil {
		return false, fmt.Errorf("invalid boolean option %s: %q", key, value)
	}
	return parsed, nil
}

func decodeStringList(value string) []string {
	value = strings.TrimSpace(value)
	if value == "" {
		return nil
	}
	var list []string
	if err := json.Unmarshal([]byte(value), &list); err == nil {
		return list
	}
	parts := strings.FieldsFunc(value, func(r rune) bool {
		return r == '\n' || r == '\r' || r == ','
	})
	list = list[:0]
	for _, part := range parts {
		part = strings.TrimSpace(strings.Trim(part, `"'`))
		if part != "" {
			list = append(list, part)
		}
	}
	return list
}

func decodeByGroup(value string) (map[string]string, error) {
	value = strings.TrimSpace(value)
	if value == "" {
		return map[string]string{}, nil
	}
	byGroup := map[string]string{}
	if err := json.Unmarshal([]byte(value), &byGroup); err == nil {
		return byGroup, nil
	}
	// 兼容 textarea 的 "group=strategy" 每行写法。
	for _, line := range strings.Split(value, "\n") {
		line = strings.TrimSpace(line)
		if line == "" {
			continue
		}
		idx := strings.IndexAny(line, "=:")
		if idx < 0 {
			return nil, fmt.Errorf("invalid group strategy line: %q", line)
		}
		group := strings.TrimSpace(line[:idx])
		strategy := strings.TrimSpace(line[idx+1:])
		if group == "" || strategy == "" {
			return nil, fmt.Errorf("invalid group strategy line: %q", line)
		}
		byGroup[group] = strategy
	}
	return byGroup, nil
}

func decodeLoadBalanceOptions(raw map[string]string, dst *operation_setting.LoadBalanceSetting) error {
	const prefix = "loadbalance_setting."
	byGroup, err := decodeByGroup(optionValue(raw, prefix+"by_group"))
	if err != nil {
		return err
	}
	for group, strategy := range byGroup {
		if !IsValidLoadBalanceStrategy(strategy) {
			return fmt.Errorf("invalid load balance strategy for group %q: %q", group, strategy)
		}
	}
	dst.ByGroup = byGroup
	if dst.SmartTopN, err = optionInt(raw, prefix+"smart_top_n"); err != nil {
		return err
	}
	if dst.SmartExplorePercent, err = optionInt(raw, prefix+"smart_explore_percent"); err != nil {
		return err
	}
	if dst.SmartFailCooldownSeconds, err = optionInt(raw, prefix+"smart_fail_cooldown_seconds"); err != nil {
		return err
	}
	if dst.SmartMinSamples, err = optionInt(raw, prefix+"smart_min_samples"); err != nil {
		return err
	}
	if dst.SmartLoadPenalty, err = optionFloat(raw, prefix+"smart_load_penalty"); err != nil {
		return err
	}
	if dst.SmartLatencyHalfLifeMinutes, err = optionFloat(raw, prefix+"smart_latency_half_life_minutes"); err != nil {
		return err
	}
	dst.Normalize()
	return nil
}

func decodeAutoModelOptions(raw map[string]string, dst *operation_setting.AutoModelSetting) error {
	const prefix = "auto_model_setting."
	enabled, err := optionBool(raw, prefix+"enabled", true)
	if err != nil {
		return err
	}
	dst.Enabled = enabled
	dst.Pool = decodeStringList(optionValue(raw, prefix+"pool"))
	dst.Normalize()
	return nil
}

func refreshRequestPolicySnapshot() error {
	common.OptionMapRWMutex.RLock()
	options := make(map[string]string)
	for key, value := range common.OptionMap {
		if IsRequestPolicyOption(key) {
			options[key] = value
		}
	}
	common.OptionMapRWMutex.RUnlock()
	snapshot, err := BuildRequestPolicy(options)
	if err == nil {
		requestPolicySnapshot.Store(snapshot)
	}
	return err
}

// UpdateRequestPolicyOptions validates the entire resulting policy before any
// write. Unknown JSON rule fields stay in the original option string.
func UpdateRequestPolicyOptions(values map[string]string) error {
	requestPolicyOptionMutex.Lock()
	defer requestPolicyOptionMutex.Unlock()
	options := maps.Clone(CurrentRequestPolicy().Options)
	for key, value := range values {
		if !IsRequestPolicyOption(key) {
			return fmt.Errorf("not a request policy option: %s", key)
		}
		options[key] = value
	}
	snapshot, err := BuildRequestPolicy(options)
	if err != nil {
		return err
	}
	if err := DB.Transaction(func(tx *gorm.DB) error {
		for key, value := range values {
			option := Option{Key: key}
			if err := tx.FirstOrCreate(&option, Option{Key: key}).Error; err != nil {
				return err
			}
			if err := tx.Model(&option).Update("value", value).Error; err != nil {
				return err
			}
		}
		return nil
	}); err != nil {
		return err
	}
	BumpSyncTopic(SyncTopicOptions)
	for key, value := range values {
		if err := updateOptionMap(key, value); err != nil {
			return err
		}
	}
	requestPolicySnapshot.Store(snapshot)
	return nil
}
