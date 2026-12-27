package model

import (
	"testing"

	"github.com/QuantumNous/new-api/common"
)

func TestShopWalletCentsConversion(t *testing.T) {
	old := common.QuotaPerUnit
	common.QuotaPerUnit = 500000
	t.Cleanup(func() { common.QuotaPerUnit = old })

	cases := []struct {
		quota int64
		cents int64
	}{
		{0, 0},
		{228575, 45},
		{500000, 100},
		{499999609798775, 99999921959},
	}
	for _, tc := range cases {
		if got := ShopWalletBalanceCents(tc.quota); got != tc.cents {
			t.Fatalf("ShopWalletBalanceCents(%d) = %d, want %d", tc.quota, got, tc.cents)
		}
	}
	if got := quotaDeltaFromCents(100); got != 500000 {
		t.Fatalf("quotaDeltaFromCents(100) = %d, want 500000", got)
	}
	if got := quotaDeltaFromCents(-45); got != -225000 {
		t.Fatalf("quotaDeltaFromCents(-45) = %d, want -225000", got)
	}
}