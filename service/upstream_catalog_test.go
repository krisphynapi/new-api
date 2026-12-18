package service

import (
	"testing"

	"github.com/QuantumNous/new-api/model"
	"github.com/glebarez/sqlite"
	"gorm.io/gorm"
)

func setupUpstreamCatalogTestDB(t *testing.T) {
	t.Helper()
	db, err := gorm.Open(sqlite.Open(":memory:"), &gorm.Config{})
	if err != nil {
		t.Fatalf("open sqlite: %v", err)
	}
	if err := db.AutoMigrate(
		&model.UpstreamAccountStat{},
		&model.UpstreamModelSnapshot{},
		&model.UpstreamModelEvent{},
	); err != nil {
		t.Fatalf("migrate: %v", err)
	}
	prev := model.DB
	model.DB = db
	t.Cleanup(func() { model.DB = prev })
}

func pricingWithGroupRatios(models []UpstreamModelEntry, ratios map[string]any) *UpstreamPricing {
	return &UpstreamPricing{Models: models, GroupRatio: ratios}
}

func TestSyncUpstreamModelCatalogBaselineAndChanges(t *testing.T) {
	setupUpstreamCatalogTestDB(t)

	initial := pricingWithGroupRatios(
		[]UpstreamModelEntry{
			{Name: "gpt-a", ModelRatio: 1.0, CompletionRatio: 2.0, EnableGroups: []string{"default", "vip"}},
			{Name: "gpt-b", ModelRatio: 0.5, CompletionRatio: 2.0, EnableGroups: []string{"default"}},
		},
		map[string]any{"default": 1.0, "vip": 2.0},
	)

	baseline, err := SyncUpstreamModelCatalog(1, initial)
	if err != nil {
		t.Fatalf("baseline sync: %v", err)
	}
	if !baseline.Baseline || baseline.ModelsCount != 2 || len(baseline.Events) != 0 {
		t.Fatalf("unexpected baseline result: %+v", baseline)
	}

	unchanged, err := SyncUpstreamModelCatalog(1, initial)
	if err != nil {
		t.Fatalf("unchanged sync: %v", err)
	}
	if unchanged.Baseline || len(unchanged.Events) != 0 {
		t.Fatalf("unchanged sync should not emit events: %+v", unchanged)
	}

	// vip group multiplier increases 2.0 -> 4.0, gpt-b drops, gpt-c is added.
	next := pricingWithGroupRatios(
		[]UpstreamModelEntry{
			{Name: "gpt-a", ModelRatio: 1.0, CompletionRatio: 2.0, EnableGroups: []string{"default", "vip"}},
			{Name: "gpt-c", ModelRatio: 3.0, CompletionRatio: 2.0, EnableGroups: []string{"default"}},
		},
		map[string]any{"default": 1.0, "vip": 4.0},
	)

	changed, err := SyncUpstreamModelCatalog(1, next)
	if err != nil {
		t.Fatalf("changed sync: %v", err)
	}
	if changed.Baseline {
		t.Fatalf("second sync must not be baseline")
	}
	if len(changed.Added) != 1 || changed.Added[0] != "gpt-c" {
		t.Fatalf("expected gpt-c added, got %+v", changed.Added)
	}
	if len(changed.Removed) != 1 || changed.Removed[0] != "gpt-b" {
		t.Fatalf("expected gpt-b removed, got %+v", changed.Removed)
	}

	var vipInputIncrease *model.UpstreamModelEvent
	var defaultInputIncrease *model.UpstreamModelEvent
	for _, event := range changed.Events {
		if event.EventType != UpstreamEventPriceIncrease {
			continue
		}
		if event.ModelName == "gpt-a" && event.GroupName == "vip" && event.Field == "input" {
			vipInputIncrease = event
		}
		if event.ModelName == "gpt-a" && event.GroupName == "default" && event.Field == "input" {
			defaultInputIncrease = event
		}
	}
	if vipInputIncrease == nil {
		t.Fatalf("expected vip group input price increase event, got %+v", changed.Events)
	}
	if vipInputIncrease.OldValue != 4.0 || vipInputIncrease.NewValue != 8.0 {
		t.Fatalf("unexpected vip price change: %+v", vipInputIncrease)
	}
	if defaultInputIncrease != nil {
		t.Fatalf("default group did not change price: %+v", defaultInputIncrease)
	}

	counts, err := model.CountUpstreamModelEvents(1, 0)
	if err != nil {
		t.Fatalf("count events: %v", err)
	}
	if counts.Added != 1 || counts.Removed != 1 || counts.PriceUp == 0 || counts.PriceDown != 0 {
		t.Fatalf("unexpected event counts: %+v", counts)
	}

	// Lower both group multipliers to confirm price decrease events.
	lowered := pricingWithGroupRatios(
		[]UpstreamModelEntry{
			{Name: "gpt-a", ModelRatio: 1.0, CompletionRatio: 2.0, EnableGroups: []string{"default", "vip"}},
			{Name: "gpt-c", ModelRatio: 3.0, CompletionRatio: 2.0, EnableGroups: []string{"default"}},
		},
		map[string]any{"default": 0.5, "vip": 2.0},
	)
	decreased, err := SyncUpstreamModelCatalog(1, lowered)
	if err != nil {
		t.Fatalf("decreased sync: %v", err)
	}
	var sawDecrease bool
	for _, event := range decreased.Events {
		if event.EventType == UpstreamEventPriceDecrease && event.GroupName == "default" {
			sawDecrease = true
		}
	}
	if !sawDecrease {
		t.Fatalf("expected default group price decrease, got %+v", decreased.Events)
	}
}
