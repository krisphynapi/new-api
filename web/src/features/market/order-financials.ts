import type { MarketOrder } from './api'
import { grass } from './format'

export function getOrderFinancials(order: MarketOrder) {
  const official = (order.seller_user_id ?? 0) <= 0
  const commissionPercent =
    order.total_price > 0
      ? Math.round(((order.commission ?? 0) / order.total_price) * 100)
      : 0

  return {
    commissionAmount: official ? '—' : grass(order.commission ?? 0),
    commissionPercent: official ? null : commissionPercent,
    sellerIncome: official ? '—' : grass(order.seller_income ?? 0),
    siteRevenue:
      official && order.status === 1 ? grass(order.total_price) : '—',
  }
}
