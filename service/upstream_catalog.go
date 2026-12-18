package service

import (
	"context"
	"errors"
	"fmt"
	"sort"
	"strings"
	"sync"
	"time"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/model"
	"gorm.io/gorm"
)

const (
	UpstreamEventModelAdded    = "model_added"
	UpstreamEventModelRemoved  = "model_removed"
	UpstreamEventPriceIncrease = "price_increased"
	UpstreamEventPriceDecrease = "price_decreased"

	upstreamCatalogMonitorInterval = 30 * time.Minute
	upstreamCatalogMonitorJobs     = 4
	upstreamCatalogCheckTimeout    = 45 * time.Second
)

type UpstreamModelStateKey struct {
	ModelName string
	GroupName string
}

type UpstreamModelState struct {
	BillingMode string
	InputPrice  float64
	OutputPrice float64
	CachePrice  float64
	FixedPrice  float64
}

type UpstreamCatalogSyncResult struct {
	AccountID   int                         `json:"account_id"`
	Baseline    bool                        `json:"baseline"`
	ModelsCount int                         `json:"models_count"`
	Added       []string                    `json:"added"`
	Removed     []string                    `json:"removed"`
	Events      []*model.UpstreamModelEvent `json:"events"`
}

type UpstreamAccountSyncResult struct {
	AccountID int    `json:"account_id"`
	OK        bool   `json:"ok"`
	Error     string `json:"error,omitempty"`
	Models    int    `json:"models"`
	Events    int    `json:"events"`
}

var upstreamSyncLocks = struct {
	mu    sync.Mutex
	locks map[int]*sync.Mutex
}{locks: map[int]*sync.Mutex{}}

func lockUpstreamAccount(accountID int) func() {
	upstreamSyncLocks.mu.Lock()
	lock, ok := upstreamSyncLocks.locks[accountID]
	if !ok {
		lock = &sync.Mutex{}
		upstreamSyncLocks.locks[accountID] = lock
	}
	upstreamSyncLocks.mu.Unlock()
	lock.Lock()
	return lock.Unlock
}

// BuildUpstreamModelStates converts a normalized pricing catalogue into the
// effective per-group prices used for change detection. New API applies its
// group_ratio multiplier to model_ratio/model_price; Sub2API group rates are
// mapped into GroupRatio by UpstreamGateway.Pricing before this runs.
func BuildUpstreamModelStates(pricing *UpstreamPricing) (map[UpstreamModelStateKey]UpstreamModelState, int) {
	if pricing == nil {
		return map[UpstreamModelStateKey]UpstreamModelState{}, 0
	}
	factors := map[string]float64{}
	groupSet := map[string]struct{}{}
	for name, raw := range pricing.GroupRatio {
		name = strings.TrimSpace(name)
		if name == "" {
			continue
		}
		factor, ok := floatValue(raw)
		if !ok || factor < 0 {
			factor = 1
		}
		factors[name] = factor
		groupSet[name] = struct{}{}
	}
	for _, entry := range pricing.Models {
		for _, group := range entry.EnableGroups {
			group = strings.TrimSpace(group)
			if group != "" {
				groupSet[group] = struct{}{}
				if _, ok := factors[group]; !ok {
					factors[group] = 1
				}
			}
		}
	}
	allGroups := make([]string, 0, len(groupSet))
	for group := range groupSet {
		allGroups = append(allGroups, group)
	}
	sort.Strings(allGroups)

	states := map[UpstreamModelStateKey]UpstreamModelState{}
	modelSet := map[string]struct{}{}
	for _, entry := range pricing.Models {
		name := strings.TrimSpace(entry.Name)
		if name == "" {
			name = strings.TrimSpace(entry.ID)
		}
		if name == "" {
			continue
		}
		modelSet[name] = struct{}{}
		groups := uniqueTrimmedStrings(entry.EnableGroups)
		if len(groups) == 0 {
			if len(allGroups) > 0 {
				groups = append(groups, allGroups...)
			} else {
				groups = []string{""}
			}
		}
		quotaType, hasQuotaType := floatValue(entry.QuotaType)
		modelPrice, hasModelPrice := floatValue(entry.ModelPrice)
		modelRatio, hasModelRatio := floatValue(entry.ModelRatio)
		completionRatio, hasCompletion := floatValue(entry.CompletionRatio)
		cacheRatio, hasCache := floatValue(entry.CacheRatio)
		fixed := (hasQuotaType && quotaType == 1) || (hasModelPrice && modelPrice > 0 && !hasModelRatio)
		for _, group := range groups {
			factor := 1.0
			if group != "" {
				if value, ok := factors[group]; ok {
					factor = value
				}
			}
			state := UpstreamModelState{BillingMode: "token"}
			if fixed {
				state.BillingMode = "fixed"
				if hasModelPrice {
					state.FixedPrice = modelPrice * factor
				}
			} else if hasModelRatio {
				input := modelRatio * 2 * factor
				state.InputPrice = input
				if hasCompletion {
					state.OutputPrice = input * completionRatio
				}
				if hasCache {
					state.CachePrice = input * cacheRatio
				}
			}
			states[UpstreamModelStateKey{ModelName: name, GroupName: group}] = state
		}
	}
	return states, len(modelSet)
}

func uniqueTrimmedStrings(items []string) []string {
	seen := map[string]struct{}{}
	out := make([]string, 0, len(items))
	for _, item := range items {
		item = strings.TrimSpace(item)
		if item == "" {
			continue
		}
		if _, ok := seen[item]; ok {
			continue
		}
		seen[item] = struct{}{}
		out = append(out, item)
	}
	sort.Strings(out)
	return out
}

func floatRoughlyEqual(a, b float64) bool {
	diff := a - b
	if diff < 0 {
		diff = -diff
	}
	return diff < 1e-9
}

func priceFieldsForMode(mode string) []string {
	if mode == "fixed" {
		return []string{"fixed"}
	}
	return []string{"input", "output", "cache"}
}

func stateFieldValue(state UpstreamModelState, field string) float64 {
	switch field {
	case "input":
		return state.InputPrice
	case "output":
		return state.OutputPrice
	case "cache":
		return state.CachePrice
	case "fixed":
		return state.FixedPrice
	default:
		return 0
	}
}

// SyncUpstreamModelCatalog diffs the freshly fetched catalogue against the
// persisted snapshot and records model add/remove and per-group price changes.
func SyncUpstreamModelCatalog(accountID int, pricing *UpstreamPricing) (*UpstreamCatalogSyncResult, error) {
	if accountID <= 0 {
		return nil, errors.New("invalid upstream account id")
	}
	unlock := lockUpstreamAccount(accountID)
	defer unlock()

	desired, modelCount := BuildUpstreamModelStates(pricing)
	existingRows, err := model.ListUpstreamModelSnapshots(accountID)
	if err != nil {
		return nil, err
	}
	existing := map[UpstreamModelStateKey]*model.UpstreamModelSnapshot{}
	prevModels := map[string][]string{}
	for _, row := range existingRows {
		key := UpstreamModelStateKey{ModelName: row.ModelName, GroupName: row.GroupName}
		existing[key] = row
		if row.Present {
			prevModels[row.ModelName] = append(prevModels[row.ModelName], row.GroupName)
		}
	}
	stat, statErr := model.GetUpstreamAccountStat(accountID)
	initialized := statErr == nil && stat != nil && stat.CatalogInitialized
	baseline := !initialized
	now := time.Now().Unix()
	result := &UpstreamCatalogSyncResult{
		AccountID:   accountID,
		Baseline:    baseline,
		ModelsCount: modelCount,
		Added:       []string{},
		Removed:     []string{},
		Events:      []*model.UpstreamModelEvent{},
	}

	desiredModels := map[string][]string{}
	keys := make([]UpstreamModelStateKey, 0, len(desired))
	for key, state := range desired {
		keys = append(keys, key)
		desiredModels[key.ModelName] = append(desiredModels[key.ModelName], key.GroupName)
		_ = state
	}
	sort.Slice(keys, func(i, j int) bool {
		if keys[i].ModelName != keys[j].ModelName {
			return keys[i].ModelName < keys[j].ModelName
		}
		return keys[i].GroupName < keys[j].GroupName
	})
	prevModelNames := make([]string, 0, len(prevModels))
	for name := range prevModels {
		prevModelNames = append(prevModelNames, name)
	}
	sort.Strings(prevModelNames)

	newEvents := []*model.UpstreamModelEvent{}
	if !baseline {
		for _, name := range sortedStringKeys(desiredModels) {
			if _, existed := prevModels[name]; !existed {
				result.Added = append(result.Added, name)
				details, _ := common.Marshal(map[string]any{"groups": uniqueTrimmedStrings(desiredModels[name])})
				newEvents = append(newEvents, &model.UpstreamModelEvent{
					AccountID: accountID, EventType: UpstreamEventModelAdded, ModelName: name,
					Details: string(details), DetectedAt: now,
				})
			}
		}
		for _, name := range prevModelNames {
			if _, still := desiredModels[name]; !still {
				result.Removed = append(result.Removed, name)
				details, _ := common.Marshal(map[string]any{"groups": uniqueTrimmedStrings(prevModels[name])})
				newEvents = append(newEvents, &model.UpstreamModelEvent{
					AccountID: accountID, EventType: UpstreamEventModelRemoved, ModelName: name,
					Details: string(details), DetectedAt: now,
				})
			}
		}
		for _, key := range keys {
			old, ok := existing[key]
			if !ok || !old.Present {
				continue
			}
			next := desired[key]
			fields := priceFieldsForMode(next.BillingMode)
			if old.BillingMode != "" && old.BillingMode != next.BillingMode {
				fields = append(fields, priceFieldsForMode(old.BillingMode)...)
			}
			seenField := map[string]struct{}{}
			for _, field := range fields {
				if _, ok := seenField[field]; ok {
					continue
				}
				seenField[field] = struct{}{}
				oldVal := stateFieldValue(UpstreamModelState{
					InputPrice: old.InputPrice, OutputPrice: old.OutputPrice,
					CachePrice: old.CachePrice, FixedPrice: old.FixedPrice,
				}, field)
				newVal := stateFieldValue(next, field)
				if floatRoughlyEqual(oldVal, newVal) {
					continue
				}
				eventType := UpstreamEventPriceIncrease
				if newVal < oldVal {
					eventType = UpstreamEventPriceDecrease
				}
				details, _ := common.Marshal(map[string]any{"billing_mode": next.BillingMode})
				newEvents = append(newEvents, &model.UpstreamModelEvent{
					AccountID: accountID, EventType: eventType, ModelName: key.ModelName,
					GroupName: key.GroupName, Field: field, OldValue: oldVal, NewValue: newVal,
					Details: string(details), DetectedAt: now,
				})
			}
		}
	}

	err = model.DB.Transaction(func(tx *gorm.DB) error {
		for _, key := range keys {
			state := desired[key]
			if old, ok := existing[key]; ok {
				old.BillingMode = state.BillingMode
				old.InputPrice = state.InputPrice
				old.OutputPrice = state.OutputPrice
				old.CachePrice = state.CachePrice
				old.FixedPrice = state.FixedPrice
				old.Present = true
				old.LastSeenAt = now
				old.UpdatedAt = now
				if err := tx.Save(old).Error; err != nil {
					return err
				}
				continue
			}
			row := &model.UpstreamModelSnapshot{
				AccountID: accountID, ModelName: key.ModelName, GroupName: key.GroupName,
				BillingMode: state.BillingMode, InputPrice: state.InputPrice,
				OutputPrice: state.OutputPrice, CachePrice: state.CachePrice,
				FixedPrice: state.FixedPrice, Present: true,
				FirstSeenAt: now, LastSeenAt: now, UpdatedAt: now,
			}
			if err := tx.Create(row).Error; err != nil {
				return err
			}
		}
		for key, row := range existing {
			if _, ok := desired[key]; ok {
				continue
			}
			if !row.Present {
				continue
			}
			row.Present = false
			row.UpdatedAt = now
			if err := tx.Save(row).Error; err != nil {
				return err
			}
		}
		if len(newEvents) > 0 {
			if err := tx.Create(&newEvents).Error; err != nil {
				return err
			}
		}
		return nil
	})
	if err != nil {
		return nil, err
	}
	result.Events = newEvents
	if err := model.UpsertUpstreamAccountStat(accountID, map[string]any{
		"models_count":        modelCount,
		"catalog_initialized": true,
		"last_synced_at":      now,
	}); err != nil {
		return result, err
	}
	return result, nil
}

func sortedStringKeys(m map[string][]string) []string {
	keys := make([]string, 0, len(m))
	for key := range m {
		keys = append(keys, key)
	}
	sort.Strings(keys)
	return keys
}

// SyncUpstreamAccountCatalog logs into the account's upstream console, pulls
// the model pricing catalogue and records any changes.
func SyncUpstreamAccountCatalog(ctx context.Context, account *model.UpstreamAccount) (*UpstreamCatalogSyncResult, error) {
	if account == nil {
		return nil, errors.New("account is nil")
	}
	parts := strings.SplitN(account.Nonce, "|", 2)
	if len(parts) != 2 {
		return nil, errors.New("stored upstream credential is invalid")
	}
	username, err := common.DecryptCredential(account.UsernameEnc, parts[0])
	if err != nil || username == "" {
		return nil, errors.New("stored upstream credential is invalid")
	}
	password, err := common.DecryptCredential(account.PasswordEnc, parts[1])
	if err != nil || password == "" {
		return nil, errors.New("stored upstream credential is invalid")
	}
	gateway := NewUpstreamGateway(account.UpstreamType, account.BaseURL)
	token, err := gateway.Login(ctx, username, password)
	if err != nil {
		account.LastError = err.Error()
		_ = model.SaveUpsertUpstreamAccount(account)
		return nil, err
	}
	pricing, err := gateway.Pricing(ctx, token)
	if err != nil {
		account.LastError = err.Error()
		_ = model.SaveUpsertUpstreamAccount(account)
		return nil, err
	}
	account.LastError = ""
	account.LastCheckedAt = time.Now().Unix()
	_ = model.SaveUpsertUpstreamAccount(account)
	return SyncUpstreamModelCatalog(account.ID, pricing)
}

func syncUpstreamAccountStats(ctx context.Context, account *model.UpstreamAccount) (UpstreamAccountSyncResult, error) {
	res := UpstreamAccountSyncResult{AccountID: account.ID}
	result, err := SyncUpstreamAccountCatalog(ctx, account)
	if err != nil {
		res.Error = err.Error()
		return res, err
	}
	res.OK = true
	res.Models = result.ModelsCount
	res.Events = len(result.Events)
	// Refresh cached profile and today's usage as part of the periodic monitor.
	parts := strings.SplitN(account.Nonce, "|", 2)
	if len(parts) != 2 {
		return res, nil
	}
	username, _ := common.DecryptCredential(account.UsernameEnc, parts[0])
	password, _ := common.DecryptCredential(account.PasswordEnc, parts[1])
	gateway := NewUpstreamGateway(account.UpstreamType, account.BaseURL)
	token, err := gateway.Login(ctx, username, password)
	if err != nil {
		return res, nil
	}
	updates := map[string]any{}
	if profile, err := gateway.Account(ctx, token); err == nil && profile != nil {
		unit := profile.QuotaUnit
		if unit <= 0 {
			unit = 500000
		}
		if v, ok := floatValue(profile.Quota); ok {
			updates["quota"] = v
			updates["quota_usd"] = v / unit
		}
		if v, ok := floatValue(profile.Balance); ok {
			updates["balance"] = v
		}
		if v, ok := floatValue(profile.UsedQuota); ok {
			updates["used_quota"] = v
			updates["used_quota_usd"] = v / unit
		}
		if v, ok := int64FromAny(profile.RequestCount); ok {
			updates["request_count"] = v
		}
	}
	if usage, err := gateway.UsageSummary(ctx, token, "today"); err == nil && usage != nil {
		unit := usage.QuotaUnit
		if unit <= 0 {
			unit = 500000
		}
		if v, ok := floatValue(usage.Quota); ok {
			updates["usage_quota"] = v
			updates["usage_quota_usd"] = v / unit
		} else if v, ok := floatValue(usage.Cost); ok {
			updates["usage_quota"] = v
			updates["usage_quota_usd"] = v / unit
		}
		if v, ok := int64FromAny(usage.RequestCount); ok {
			updates["usage_requests"] = v
		}
	}
	if len(updates) > 0 {
		_ = model.UpsertUpstreamAccountStat(account.ID, updates)
	}
	return res, nil
}

// SyncAllUpstreamAccounts logs into every managed account with bounded
// concurrency and syncs its catalogue and cached stats.
func SyncAllUpstreamAccounts(ctx context.Context) []UpstreamAccountSyncResult {
	accounts, err := model.ListUpstreamAccounts()
	if err != nil {
		return []UpstreamAccountSyncResult{{Error: err.Error()}}
	}
	results := make([]UpstreamAccountSyncResult, len(accounts))
	sem := make(chan struct{}, upstreamCatalogMonitorJobs)
	var wg sync.WaitGroup
	for i, account := range accounts {
		wg.Add(1)
		go func(index int, acc *model.UpstreamAccount) {
			defer wg.Done()
			sem <- struct{}{}
			defer func() { <-sem }()
			accCtx, cancel := context.WithTimeout(ctx, upstreamCatalogCheckTimeout)
			defer cancel()
			res, err := syncUpstreamAccountStats(accCtx, acc)
			if err != nil && res.Error == "" {
				res.Error = err.Error()
			}
			results[index] = res
		}(i, account)
	}
	wg.Wait()
	return results
}

// StartUpstreamCatalogMonitorTask periodically refreshes managed upstream
// catalogues so model additions/removals and price changes are tracked even
// when nobody opens the admin console.
func StartUpstreamCatalogMonitorTask() {
	if !common.IsMasterNode {
		return
	}
	go func() {
		timer := time.NewTimer(45 * time.Second)
		defer timer.Stop()
		<-timer.C
		for {
			ctx, cancel := context.WithTimeout(context.Background(), 5*time.Minute)
			results := SyncAllUpstreamAccounts(ctx)
			cancel()
			var failed int
			for _, item := range results {
				if !item.OK {
					failed++
				}
			}
			common.SysLog(fmt.Sprintf("upstream catalog monitor: accounts=%d failed=%d", len(results), failed))
			time.Sleep(upstreamCatalogMonitorInterval)
		}
	}()
}

func int64FromAny(v any) (int64, bool) {
	if f, ok := floatValue(v); ok {
		return int64(f), true
	}
	if i, ok := intValue(v); ok {
		return int64(i), true
	}
	return 0, false
}
