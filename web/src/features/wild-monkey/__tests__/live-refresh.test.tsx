/*
Copyright (C) 2023-2026 QuantumNous

This program is free software: you can redistribute it and/or modify
it under the terms of the GNU Affero General Public License as
published by the Free Software Foundation, either version 3 of the License, or
(at your option) any later version.

This program is distributed in the hope that it will be useful,
but WITHOUT ANY WARRANTY; without even the implied warranty of
MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE. See the
GNU Affero General Public License for more details.

You should have received a copy of the GNU Affero General Public License
along with this program. If not, see <https://www.gnu.org/licenses/>.

For commercial licensing, please contact support@quantumnous.com
*/
import { render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { WildMonkeyLiveBadge } from '../components/wild-monkey-live-badge'
import {
  WILD_MONKEY_POLL_INTERVAL_MS,
  wildMonkeyLiveOptions,
} from '../lib/poll-options'

describe('wild monkey live refresh', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] })
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it('polls every 5 seconds so numbers stay live without manual refresh', () => {
    expect(WILD_MONKEY_POLL_INTERVAL_MS).toBe(5_000)
    expect(wildMonkeyLiveOptions.refetchInterval).toBe(5_000)
  })

  it('pauses polling while the page is in the background', () => {
    // 页面不可见时不该继续打接口 —— 用户看不到，纯浪费。
    expect(wildMonkeyLiveOptions.refetchIntervalInBackground).toBe(false)
  })

  it('refreshes immediately when the window regains focus', () => {
    // 切回窗口时立刻刷一次，用户不用干等下一个 5 秒周期。
    expect(wildMonkeyLiveOptions.refetchOnWindowFocus).toBe(true)
  })
})

describe('WildMonkeyLiveBadge', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] })
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it('shows the auto-refresh hint while idle', () => {
    render(<WildMonkeyLiveBadge isFetching={false} />)
    expect(
      screen.getByText('Auto-refreshing every 5 seconds')
    ).toBeInTheDocument()
  })

  it('shows a refreshing state while a request is in flight', () => {
    render(<WildMonkeyLiveBadge isFetching />)
    expect(screen.getByText('Refreshing…')).toBeInTheDocument()
  })
})
