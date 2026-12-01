package model

import (
	"sort"
	"sync"
	"time"

	"github.com/QuantumNous/new-api/common"
)

type CacheHitRates struct {
	Groups      map[string]*float64            `json:"groups"`
	Models      map[string]*float64            `json:"models"`
	GroupModels map[string]map[string]*float64 `json:"group_models"`
}

var cacheHitRatesCache struct {
	sync.Mutex
	at    time.Time
	value CacheHitRates
}

const (
	// cacheHitSampleWindowHours is the size of the recent time window used for
	// cache hit rate samples.
	cacheHitSampleWindowHours = 2
	// cacheHitProbeTokenThreshold: requests with fewer prompt tokens than this
	// are treated as liveness probes and excluded from the cache hit rate.
	cacheHitProbeTokenThreshold = 500
	// cacheHitMinInputTokens: minimum accumulated input tokens (after excluding
	// probes) required to report a cache hit rate. Below this, nil is returned.
	cacheHitMinInputTokens = 100000
)

// recentCacheHitRate computes a token-weighted cache hit rate over a strict
// recent time window. Liveness probes (prompt_tokens < cacheHitProbeTokenThreshold)
// are excluded. The result is (sum cache tokens / sum input tokens) * 100,
// capped at 100. When accumulated input tokens are below cacheHitMinInputTokens,
// nil is returned to indicate insufficient data.
func recentCacheHitRate(group, name string) (*float64, error) {
	cutoff := time.Now().Add(-time.Duration(cacheHitSampleWindowHours) * time.Hour).Unix()
	query := LOG_DB.Model(&Log{}).Select("prompt_tokens, other").Where("type IN ?", []int{LogTypeConsume, LogTypeError}).Where("created_at >= ?", cutoff)
	if group != "" {
		query = query.Where(logGroupCol+" = ?", group)
	}
	if name != "" {
		query = query.Where("model_name = ?", name)
	}
	var logs []Log
	if err := query.Find(&logs).Error; err != nil {
		return nil, err
	}

	var hitTokens float64
	var inputTokens float64
	for _, log := range logs {
		if !log.IsStream {
			continue
		}
		if log.PromptTokens < cacheHitProbeTokenThreshold {
			continue
		}
		var other struct {
			Cache  float64 `json:"cache_tokens"`
			Claude bool    `json:"claude"`
			Write  float64 `json:"cache_creation_tokens"`
			Write5 float64 `json:"cache_creation_tokens_5m"`
			Write1 float64 `json:"cache_creation_tokens_1h"`
		}
		if log.Other != "" {
			_ = common.UnmarshalJsonStr(log.Other, &other)
		}
		write := 0.0
		if other.Claude {
			write = other.Write
			if other.Write5 > 0 || other.Write1 > 0 {
				write = other.Write5 + other.Write1
			}
			if write < 0 {
				write = 0
			}
		}
		cache := other.Cache
		if cache < 0 {
			cache = 0
		}
		hitTokens += cache + write
		inputTokens += float64(log.PromptTokens) + write
	}

	if inputTokens < cacheHitMinInputTokens {
		return nil, nil
	}
	rate := min(100, max(0, hitTokens/inputTokens*100))
	return &rate, nil
}

func GetCacheHitRates() (CacheHitRates, error) {
	cacheHitRatesCache.Lock()
	defer cacheHitRatesCache.Unlock()
	if time.Since(cacheHitRatesCache.at) < time.Minute {
		return cacheHitRatesCache.value, nil
	}
	result := CacheHitRates{Groups: map[string]*float64{}, Models: map[string]*float64{}, GroupModels: map[string]map[string]*float64{}}
	groups, err := GetEnabledGroupModels()
	if err != nil {
		return result, err
	}
	for group, models := range groups {
		result.Groups[group], err = recentCacheHitRate(group, "")
		if err != nil {
			return result, err
		}
		result.GroupModels[group] = map[string]*float64{}
		for _, name := range models {
			result.GroupModels[group][name], err = recentCacheHitRate(group, name)
			if err != nil {
				return result, err
			}
		}
	}
	cacheHitRatesCache.value, cacheHitRatesCache.at = result, time.Now()
	return result, nil
}

// trimmedCacheHitRate is retained for group metrics tests and other callers
// that still use per-request averaging. The cache hit rate endpoint itself no
// longer uses this; it computes a token-weighted rate in recentCacheHitRate.
func trimmedCacheHitRate(rates []float64) *float64 {
	if len(rates) == 0 {
		return nil
	}
	sort.Float64s(rates)
	if len(rates) > 6 {
		rates = rates[3 : len(rates)-3]
	}
	total := 0.0
	for _, rate := range rates {
		total += rate
	}
	value := total / float64(len(rates))
	return &value
}
