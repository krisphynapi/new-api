import { describe, expect, test, vi } from 'vitest'

import type { MarketOrder } from '../api'
import { getOrderFinancials } from '../order-financials'

vi.mock('../format', () => ({
  grass: (amount: number) => `amount:${amount}`,
}))

function order(overrides: Partial<MarketOrder> = {}): MarketOrder {
  return {
    id: 1,
    trade_no: 'trade-1',
    user_id: 2,
    product_id: 3,
    product_name: 'Product',
    quantity: 1,
    unit_price: 100,
    total_price: 100,
    status: 1,
    remark: '',
    created_at: 1,
    refunded_at: 0,
    ...overrides,
  }
}

describe('admin order financial display', () => {
  test('shows paid official total as site revenue and no seller payout or commission', () => {
    expect(
      getOrderFinancials(
        order({
          seller_user_id: 0,
          total_price: 250,
          commission: 0,
          seller_income: 0,
        })
      )
    ).toEqual({
      commissionAmount: '—',
      commissionPercent: null,
      sellerIncome: '—',
      siteRevenue: 'amount:250',
    })
  })

  test.each([0, 2, 3])(
    'does not count official status %i as site revenue',
    (status) => {
      expect(
        getOrderFinancials(
          order({ seller_user_id: 0, status, total_price: 250 })
        ).siteRevenue
      ).toBe('—')
    }
  )

  test('preserves seller commission and income and leaves site revenue blank', () => {
    expect(
      getOrderFinancials(
        order({
          seller_user_id: 9,
          total_price: 200,
          commission: 10,
          seller_income: 190,
        })
      )
    ).toEqual({
      commissionAmount: 'amount:10',
      commissionPercent: 5,
      sellerIncome: 'amount:190',
      siteRevenue: '—',
    })
  })
})
