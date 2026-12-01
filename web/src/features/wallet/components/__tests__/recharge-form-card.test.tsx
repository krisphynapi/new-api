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
import { render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'

import type { PaymentMethod, TopupInfo } from '../../types'
import { RechargeFormCard } from '../recharge-form-card'

const primaryAndBackup: PaymentMethod[] = [
  { name: '微信', type: 'wxpay', icon: 'SiWechat', min_topup: 5 },
  { name: '支付宝', type: 'alipay', icon: 'SiAlipay', min_topup: 5 },
  {
    name: '微信(备用)',
    type: 'wxpay',
    icon: 'SiWechat',
    provider: 'pmvxos5sk41fw',
    min_topup: 5,
  },
  {
    name: '支付宝(备用)',
    type: 'alipay',
    icon: 'SiAlipay',
    provider: 'pmvxos5sk41fw',
    min_topup: 5,
  },
]

function buildTopupInfo(payMethods: PaymentMethod[]): TopupInfo {
  return {
    enable_online_topup: true,
    enable_stripe_topup: false,
    enable_creem_topup: false,
    enable_waffo_topup: false,
    enable_waffo_pancake_topup: false,
    enable_redemption: true,
    pay_methods: payMethods,
    min_topup: 5,
    amount_options: [5, 10, 20, 50],
    discount: {},
  } as unknown as TopupInfo
}

function buildProps(payMethods: PaymentMethod[], amount: number) {
  return {
    topupInfo: buildTopupInfo(payMethods),
    presetAmounts: [],
    selectedPreset: null,
    onSelectPreset: () => {},
    topupAmount: amount,
    onTopupAmountChange: () => {},
    paymentAmount: amount,
    calculating: false,
    onPaymentMethodSelect: () => {},
    paymentLoading: null,
    redemptionCode: '',
    onRedemptionCodeChange: () => {},
    onRedeem: () => {},
    redeeming: false,
  }
}

function paymentButtons() {
  return screen
    .getAllByRole('button')
    .filter((button) => (button.textContent || '').trim() !== 'Redeem')
}

describe('RechargeFormCard payment methods', () => {
  it('renders one button per configured method', () => {
    render(<RechargeFormCard {...buildProps(primaryAndBackup, 5)} />)

    const buttons = paymentButtons()
    expect(buttons.map((button) => button.textContent?.trim())).toEqual([
      '微信',
      '支付宝',
      '微信(备用)',
      '支付宝(备用)',
    ])
    expect(buttons.every((button) => !(button as HTMLButtonElement).disabled))
      .toBe(true)
  })

  it('does not leave stale disabled buttons when the amount crosses the minimum', () => {
    const { rerender } = render(
      <RechargeFormCard {...buildProps(primaryAndBackup, 0)} />
    )

    // Below the minimum every method is disabled and shows the hint
    expect(paymentButtons()).toHaveLength(4)
    expect(
      paymentButtons().every((button) => (button as HTMLButtonElement).disabled)
    ).toBe(true)
    // i18n is stubbed in tests, so the hint only contributes the number
    expect(
      paymentButtons().every((button) =>
        (button.textContent || '').includes('5')
      )
    ).toBe(true)

    rerender(<RechargeFormCard {...buildProps(primaryAndBackup, 5)} />)

    // Regression: a bare `type` key in the disabled branch collided for the
    // again wxpay/alipay pairs and left two dead gray buttons behind (6 total).
    const buttons = paymentButtons()
    expect(buttons).toHaveLength(4)
    expect(buttons.map((button) => button.textContent?.trim())).toEqual([
      '微信',
      '支付宝',
      '微信(备用)',
      '支付宝(备用)',
    ])
    expect(
      buttons.every((button) => !(button as HTMLButtonElement).disabled)
    ).toBe(true)
    expect(
      paymentButtons().some((button) => (button.textContent || '').includes('5'))
    ).toBe(false)
  })

  it('keeps duplicate types with distinct providers independent', () => {
    const methods: PaymentMethod[] = [
      { name: '微信', type: 'wxpay', icon: 'SiWechat', min_topup: 5 },
      { name: '微信二', type: 'wxpay', icon: 'SiWechat', min_topup: 5 },
      {
        name: '微信(备用)',
        type: 'wxpay',
        icon: 'SiWechat',
        provider: 'p1',
        min_topup: 5,
      },
    ]

    const { rerender } = render(<RechargeFormCard {...buildProps(methods, 0)} />)
    expect(paymentButtons()).toHaveLength(3)

    rerender(<RechargeFormCard {...buildProps(methods, 5)} />)
    expect(paymentButtons().map((b) => b.textContent?.trim())).toEqual([
      '微信',
      '微信二',
      '微信(备用)',
    ])
  })
})
