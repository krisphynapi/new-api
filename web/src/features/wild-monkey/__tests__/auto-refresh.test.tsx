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
import {
  QueryClient,
  QueryClientProvider,
  useQuery,
} from '@tanstack/react-query'
import { act, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { WildMonkeyUsageTable } from '../components/wild-monkey-usage-table'
import type { WildMonkeyUsageItem } from '../api'
import { wildMonkeyLiveOptions } from '../lib/poll-options'

/**
 * 用真实的 QueryClient 跑一次轮询，验证「每 5 秒自动重新取数」这条契约
 * 真的生效 —— 光断言配置常量不够，配置写错（比如没 spread 进 useQuery）
 * 那样测就会漏掉。
 */
function LiveProbe(props: { onFetch: () => void }) {
  const query = useQuery({
    queryKey: ['live-probe'],
    queryFn: async () => {
      props.onFetch()
      return { ok: true }
    },
    ...wildMonkeyLiveOptions,
  })
  return <span>{query.data?.ok ? 'loaded' : 'loading'}</span>
}

describe('wild monkey auto-refresh polling', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] })
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it('re-fetches every 5 seconds without any user interaction', async () => {
    const onFetch = vi.fn()
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    })

    render(
      <QueryClientProvider client={client}>
        <LiveProbe onFetch={onFetch} />
      </QueryClientProvider>
    )

    await screen.findByText('loaded')
    expect(onFetch).toHaveBeenCalledTimes(1)

    // 不到 5 秒不该刷新
    await act(async () => {
      await vi.advanceTimersByTimeAsync(4_000)
    })
    expect(onFetch).toHaveBeenCalledTimes(1)

    // 过了 5 秒应该自动再取一次
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1_500)
    })
    expect(onFetch).toHaveBeenCalledTimes(2)

    // 再过一个周期
    await act(async () => {
      await vi.advanceTimersByTimeAsync(5_000)
    })
    expect(onFetch).toHaveBeenCalledTimes(3)
  })
})

describe('WildMonkeyUsageTable', () => {
  it('renders one row per usage entry with byte counts', () => {
    const items: WildMonkeyUsageItem[] = [
      {
        id: 1,
        channel_id: 3,
        request_id: 'req-1',
        bytes_in: 100,
        bytes_out: 200,
        quota: 1,
        pre_consumed: 489,
        status: 'success',
        error: '',
        created_at: 1788840000,
      },
    ]
    render(
      <WildMonkeyUsageTable
        items={items}
        loading={false}
        total={1}
        page={1}
        pageSize={20}
        status=''
        onPageChange={() => {}}
        onStatusChange={() => {}}
      />
    )

    // 表格展示时间、状态与上下行字节
    expect(screen.getByText('100 B')).toBeInTheDocument()
    expect(screen.getByText('200 B')).toBeInTheDocument()
    expect(
      screen.getByText('wild_monkey_status_success')
    ).toBeInTheDocument()
  })
})
