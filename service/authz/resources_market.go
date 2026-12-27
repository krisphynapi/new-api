/*
Copyright (C) 2023-2026 QuantumNous

This program is free software: you can redistribute it and/or modify
it under the terms of the GNU Affero General Public License as
published by the Free Software Foundation, either version 3 of the
License, or (at your option) any later version.

This program is distributed in the hope that it will be useful, but
WITHOUT ANY WARRANTY; without even the implied warranty of
MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE. See the
GNU Affero General Public License for more details.

You should have received a copy of the GNU Affero General Public License
along with this program. If not, see <https://www.gnu.org/licenses/>.

For commercial licensing, please contact support@quantumnous.com
*/
package authz

// Market（卡密市场）的权限资源。
//
// 三档权限分开，是因为这三件事能造成的破坏差一个量级：
//   market:read         看商品与订单列表（不含任何卡密内容）
//   market:write        改商品、改价、导入库存、补发、退款 —— 能动资产
//   market:content_read 看已经发出去的卡密明文 —— 能直接拿走货
//
// read/write 默认同时授予 admin 与 root（保持主站管理员在 /market 的身份一致）；
// market_content_read 仍只给 root，发权限时必须单独勾。

const (
	ResourceMarket = "market"

	ActionMarketRead        = "read"
	ActionMarketWrite       = "write"
	ActionMarketContentRead = "content_read"
)

var (
	MarketRead        = Permission{Resource: ResourceMarket, Action: ActionMarketRead}
	MarketWrite       = Permission{Resource: ResourceMarket, Action: ActionMarketWrite}
	MarketContentRead = Permission{Resource: ResourceMarket, Action: ActionMarketContentRead}
)

func init() {
	RegisterResource(ResourceDefinition{
		Resource: ResourceMarket,
		LabelKey: "Market",
		Actions: []ActionDefinition{
			{
				Action:         ActionMarketRead,
				LabelKey:       "View market products and orders",
				DescriptionKey: "Read the product list, stock counters and order metadata of the Market. Delivered card secrets stay hidden.",
				DefaultRoles:   []string{BuiltInRoleAdmin},
			},
			{
				Action:         ActionMarketWrite,
				LabelKey:       "Manage market products, stock and orders",
				DescriptionKey: "Create and edit products, change prices, import or void stock, resend and refund orders. Economic grant.",
				DefaultRoles:   []string{BuiltInRoleAdmin},
			},
			{
				Action:         ActionMarketContentRead,
				LabelKey:       "View delivered card secrets",
				DescriptionKey: "Decrypt and read card secrets already delivered to buyers. Every read is written to the market audit log. Economic grant.",
			},
		},
	})
}
