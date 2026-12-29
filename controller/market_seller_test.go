package controller

import (
	"testing"

	"github.com/QuantumNous/new-api/model"
)

// copyable 文本商品（同一份内容卖 N 份）的库存份数必须能进入卖家待审补丁，
// 否则上架后的卖家在编辑页改库存永远不会生效；pool 模式的库存由卡密池行数派生，不进补丁。
func TestMarketPatchDiffStockSemantics(t *testing.T) {
	base := &model.MarketProduct{
		Name:        "test copyable",
		DeliverType: model.MarketDeliverText,
		StockMode:   model.MarketStockCopyable,
		RemainStock: 0,
	}
	payload := &marketProductPayload{
		Name:        base.Name,
		DeliverType: model.MarketDeliverText,
		StockMode:   model.MarketStockCopyable,
		RemainStock: 50,
	}
	diff := marketPatchDiff(base, payload)
	if got, ok := diff["remain_stock"]; !ok || got != 50 {
		t.Fatalf("copyable text remain_stock should enter patch, got ok=%v value=%v", ok, got)
	}

	poolBase := &model.MarketProduct{
		Name:        "test pool",
		DeliverType: model.MarketDeliverText,
		StockMode:   model.MarketStockPool,
		RemainStock: 0,
	}
	poolPayload := &marketProductPayload{
		Name:        poolBase.Name,
		DeliverType: model.MarketDeliverText,
		StockMode:   model.MarketStockPool,
		RemainStock: 50,
	}
	poolDiff := marketPatchDiff(poolBase, poolPayload)
	if _, ok := poolDiff["remain_stock"]; ok {
		t.Fatalf("pool remain_stock must stay out of patch (derived from pool rows)")
	}

	bundleBase := &model.MarketProduct{
		Name:        "test bundle",
		DeliverType: model.MarketDeliverBundle,
		StockMode:   model.MarketStockCopyable,
		RemainStock: 0,
	}
	bundlePayload := &marketProductPayload{
		Name:        bundleBase.Name,
		DeliverType: model.MarketDeliverBundle,
		StockMode:   model.MarketStockCopyable,
		RemainStock: 30,
	}
	bundleDiff := marketPatchDiff(bundleBase, bundlePayload)
	if got, ok := bundleDiff["remain_stock"]; !ok || got != 30 {
		t.Fatalf("bundle remain_stock should enter patch, got ok=%v value=%v", ok, got)
	}
}