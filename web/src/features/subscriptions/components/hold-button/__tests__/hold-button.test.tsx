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
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'

import { HoldButton } from '../hold-button'

beforeEach(() => {
  vi.useFakeTimers()
  // jsdom 无稳定 rAF 时钟，用定时器模拟并按时间推进。
  vi.stubGlobal(
    'requestAnimationFrame',
    (callback: FrameRequestCallback) =>
      setTimeout(() => callback(performance.now()), 16) as unknown as number
  )
  vi.stubGlobal('cancelAnimationFrame', (handle: number) =>
    clearTimeout(handle as unknown as NodeJS.Timeout)
  )
})

afterEach(() => {
  cleanup()
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

function renderHold(overrides: Partial<Parameters<typeof HoldButton>[0]> = {}) {
  const onHold = vi.fn()
  const onTap = vi.fn()
  render(
    <HoldButton
      holdTime={600}
      releaseTime={100}
      resetAfter={0}
      onHold={onHold}
      onTap={onTap}
      {...overrides}
    >
      按住支付
    </HoldButton>
  )
  return { onHold, onTap, button: screen.getByRole('button') }
}

test('按住蓄满后触发 onHold 并进入 done 状态', () => {
  const { onHold, button } = renderHold()

  fireEvent.pointerDown(button, { button: 0, isPrimary: true, pointerId: 1 })
  act(() => {
    vi.advanceTimersByTime(900)
  })

  expect(onHold).toHaveBeenCalledTimes(1)
  expect(button.getAttribute('data-phase')).toBe('done')
})

test('中途松手回弹且不触发', () => {
  const { onHold, onTap, button } = renderHold()

  fireEvent.pointerDown(button, { button: 0, isPrimary: true, pointerId: 1 })
  act(() => {
    vi.advanceTimersByTime(400)
  })
  fireEvent.pointerUp(button, { pointerId: 1 })
  act(() => {
    vi.advanceTimersByTime(1000)
  })

  expect(onHold).not.toHaveBeenCalled()
  // 超过 TAP_MS(250ms) 的松手不算点击
  expect(onTap).not.toHaveBeenCalled()
  expect(button.getAttribute('data-phase')).toBe('idle')
})

test('短按走 onTap 而不是 onHold', () => {
  const { onHold, onTap, button } = renderHold()

  fireEvent.pointerDown(button, { button: 0, isPrimary: true, pointerId: 1 })
  act(() => {
    vi.advanceTimersByTime(80)
  })
  fireEvent.pointerUp(button, { pointerId: 1 })

  expect(onTap).toHaveBeenCalledTimes(1)
  expect(onHold).not.toHaveBeenCalled()
})

test('键盘空格按住同样可以蓄满（可访问性）', () => {
  const { onHold, button } = renderHold()

  fireEvent.keyDown(button, { key: ' ' })
  act(() => {
    vi.advanceTimersByTime(900)
  })

  expect(onHold).toHaveBeenCalledTimes(1)
})

test('禁用状态不响应指针与键盘', () => {
  const { onHold, onTap, button } = renderHold({ disabled: true })

  fireEvent.pointerDown(button, { button: 0, isPrimary: true, pointerId: 1 })
  act(() => {
    vi.advanceTimersByTime(900)
  })
  fireEvent.pointerUp(button, { pointerId: 1 })
  fireEvent.keyDown(button, { key: ' ' })

  expect(onHold).not.toHaveBeenCalled()
  expect(onTap).not.toHaveBeenCalled()
})
