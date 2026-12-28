import type { MarketOrder } from './api'
import { grass } from './format'

export function getOrderFinancials(order: MarketOrder) {
  const official = (order.seller_user_id ?? 0) <= 0

  return {
    sellerIncome: official ? '—' : grass(order.seller_income ?? 0),
    siteRevenue:
      official && order.status === 1 ? grass(order.total_price) : '—',
  }
}
