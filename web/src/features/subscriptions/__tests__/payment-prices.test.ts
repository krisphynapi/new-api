/*
Copyright (C) 2023-2026 QuantumNous

This program is free software: you can redistribute it and/or modify
it under the terms of the GNU Affero General Public License as
published by the Free Software Foundation, either version 3 of the
License, or (at your option) any later version.

This program is distributed in the hope that it will be useful,
but WITHOUT ANY WARRANTY; without even the implied warranty of
MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE. See the
GNU Affero General Public License for more details.

You should have received a copy of the GNU Affero General Public License
along with this program. If not, see <https://www.gnu.org/licenses/>.

For commercial licensing, please contact support@quantumnous.com
*/
import { expect, test } from 'vitest'

import {
  parsePlanPaymentPrices,
  planLowestPrice,
  planPriceForMethod,
} from '../lib'

// spec 260：余额价用基准价，在线方式用各自配置价；卡片展示最低价。
const plan = {
  price_amount: 200,
  payment_prices: JSON.stringify({ wxpay: 30, alipay: 30 }),
}

test('余额支付始终使用套餐基准价', () => {
  expect(planPriceForMethod(plan, 'balance')).toBe(200)
  expect(planPriceForMethod(plan, '')).toBe(200)
})

test('在线支付使用按方式配置的价格', () => {
  expect(planPriceForMethod(plan, 'wxpay')).toBe(30)
  expect(planPriceForMethod(plan, 'alipay')).toBe(30)
})

test('未配置的在线方式回退基准价', () => {
  expect(planPriceForMethod(plan, 'stripe')).toBe(200)
})

test('卡片展示最低可支付价', () => {
  expect(planLowestPrice(plan)).toBe(30)
  expect(planLowestPrice({ price_amount: 12 })).toBe(12)
})

test('非法或空配置被安全忽略', () => {
  expect(parsePlanPaymentPrices({ payment_prices: 'not json' })).toEqual({})
  expect(parsePlanPaymentPrices({})).toEqual({})
  // 余额键与负数被剔除
  expect(
    parsePlanPaymentPrices({
      payment_prices: JSON.stringify({ balance: 1, wxpay: 30, bad: -5 }),
    })
  ).toEqual({ wxpay: 30 })
  expect(planLowestPrice({ price_amount: 200 })).toBe(200)
})
