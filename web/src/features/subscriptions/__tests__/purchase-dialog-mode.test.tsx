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
import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, expect, test, vi } from 'vitest'

vi.mock('@/hooks/use-status', () => ({
  useStatus: () => ({ status: {} }),
}))
vi.mock('@/hooks/use-system-config', () => ({
  useSystemConfig: () => ({ currency: { quotaPerUnit: 500000 } }),
}))

import { SubscriptionPurchaseDialog } from '../components/dialogs/subscription-purchase-dialog'

const plan = {
  plan: {
    id: 1,
    title: '尊享装',
    subtitle: '',
    price_amount: 200,
    currency: 'USD',
    duration_unit: 'month',
    duration_value: 3,
    quota_reset_period: 'never',
    enabled: true,
    sort_order: 0,
    allow_balance_pay: true,
    max_purchase_per_user: 0,
    plan_type: 'priority_pass',
    total_amount: 7500000,
    payment_prices: JSON.stringify({ wxpay: 30, alipay: 30 }),
  },
} as never

const epayMethods = [
  { type: 'wxpay', name: '微信' },
  { type: 'alipay', name: '支付宝' },
]

afterEach(() => cleanup())

// spec 265：从卡片选「余额支付」时，弹窗不应再出现在线支付方式。
test('选余额支付时隐藏在线支付方式', () => {
  render(
    <SubscriptionPurchaseDialog
      open
      onOpenChange={() => {}}
      plan={plan}
      enableOnlineTopUp
      epayMethods={epayMethods}
      initialMethod='balance'
      userQuota={999999999}
    />
  )
  expect(screen.queryByText('选择支付方式')).not.toBeInTheDocument()
})

test('选微信时隐藏余额支付区块', () => {
  render(
    <SubscriptionPurchaseDialog
      open
      onOpenChange={() => {}}
      plan={plan}
      enableOnlineTopUp
      epayMethods={epayMethods}
      initialMethod='wxpay'
      userQuota={999999999}
    />
  )
  expect(screen.queryByText('使用余额支付')).not.toBeInTheDocument()
})
