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
import { act, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'

import { PaymentConfirmDialog } from '../payment-confirm-dialog'

// spec 069：充值确认弹窗的公告 + 倒计时
const baseProps = {
  open: true,
  onOpenChange: () => {},
  onConfirm: () => {},
  topupAmount: 10,
  paymentAmount: 10,
  paymentMethod: { type: 'wechat', name: 'WeChat' } as never,
  calculating: false,
  processing: false,
}

function lastButton() {
  const buttons = screen.getAllByRole('button')
  return buttons.at(-1)
}

describe('PaymentConfirmDialog (spec 069)', () => {
  it('renders the admin-configured recharge notice', () => {
    render(<PaymentConfirmDialog {...baseProps} notice='请确认收款方' />)
    expect(screen.getByText('请确认收款方')).toBeTruthy()
  })

  it('keeps the confirm action disabled until the countdown reaches zero', async () => {
    vi.useFakeTimers()
    try {
      render(<PaymentConfirmDialog {...baseProps} countdownSeconds={3} />)
      expect(lastButton()).toBeDisabled()
      await act(async () => {
        await vi.advanceTimersByTimeAsync(3000)
      })
      expect(lastButton()).not.toBeDisabled()
    } finally {
      vi.useRealTimers()
    }
  })

  it('does not gate confirmation when the countdown is zero', () => {
    render(<PaymentConfirmDialog {...baseProps} countdownSeconds={0} />)
    expect(lastButton()).not.toBeDisabled()
  })
})
