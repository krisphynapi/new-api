package service

import (
	"math/rand"
	"testing"

	"github.com/QuantumNous/new-api/model"
)

func prizeSet() []model.LuckyWheelPrize {
	return []model.LuckyWheelPrize{
		{ID: "none", Name: "谢谢参与", Probability: 40, Quota: 0},
		{ID: "a", Name: "1 元", Probability: 40, Quota: 500000, Stock: 100},
		{ID: "b", Name: "10 元", Probability: 20, Quota: 5000000, Stock: 10},
	}
}

func TestLuckyWheelValidateConfig(t *testing.T) {
	good := model.LuckyWheelConfig{
		Enabled: true, MoneyPerChance: 10, ChanceValidityDays: 30, DailyDrawLimit: 0,
		Prizes: prizeSet(),
		Milestones: []model.LuckyWheelMilestone{{ID: "m1", Threshold: 100, Tickets: 1}},
	}
	if err := validateLuckyWheelConfig(good); err != nil { t.Fatalf("valid rejected: %v", err) }
	bad := good
	bad.Prizes = []model.LuckyWheelPrize{{ID: "a", Probability: 40, Quota: 1}, {ID: "b", Probability: 50, Quota: 1}}
	if err := validateLuckyWheelConfig(bad); err != ErrBadProbability { t.Fatalf("got %v want probability", err) }
}

func TestLuckyWheelPickPrizeDistribution(t *testing.T) {
	prizes := []model.LuckyWheelPrize{
		{ID: "a", Probability: 20, Quota: 500000, Stock: 100},
		{ID: "b", Probability: 30, Quota: 500000, Stock: 100},
		{ID: "c", Probability: 50, Quota: 500000, Stock: 100},
	}
	r := rand.New(rand.NewSource(42))
	counts := map[string]int{}
	const n = 100000
	for i := 0; i < n; i++ { p := pickPrize(prizes, r.Float64()); counts[p.ID]++ }
	for id, want := range map[string]float64{"a": 20, "b": 30, "c": 50} {
		got := float64(counts[id]) / n * 100
		if diff := got - want; diff < -1 || diff > 1 { t.Fatalf("%s got %.2f want %.2f", id, got, want) }
	}
}

func TestLuckyWheelPickPrizeExcludesZeroStock(t *testing.T) {
	prizes := []model.LuckyWheelPrize{
		{ID: "a", Probability: 50, Quota: 500000, Stock: 0},
		{ID: "b", Probability: 50, Quota: 500000, Stock: 5},
	}
	for i := 0; i < 100; i++ {
		p := pickPrize(prizes, rand.Float64())
		if p.ID != "b" { t.Fatalf("zero-stock excluded, got %s", p.ID) }
	}
}
