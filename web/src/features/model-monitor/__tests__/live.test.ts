import { describe, expect, test } from 'vitest'

import { mergeRecentUpdates } from '../live'
import type { MonitorData } from '../types'

function baseData(): MonitorData {
  return {
    sample_limit: 3,
    probe_count: 3,
    recent_cursor: 30,
    fetched_at: 1,
    summary: {
      total_models: 2,
      total_requests: 3,
      avg_success_rate: 66.67,
      avg_latency_ms: 300,
      avg_tps: 50,
      ok_count: 0,
      degraded_count: 0,
      down_count: 0,
      unknown_count: 0,
    },
    rows: [],
    group_summaries: [
      {
        group: 'vip',
        model_count: 2,
        request_count: 3,
        success_rate: 66.67,
        avg_latency_ms: 300,
        avg_ttft_ms: 0,
        avg_tps: 50,
        models: [],
        spark: [
          {
            id: 10,
            ts: 1,
            success_rate: 100,
            request_count: 1,
            success_count: 1,
            avg_latency_ms: 100,
          },
          {
            id: 20,
            ts: 2,
            success_rate: 0,
            request_count: 1,
            success_count: 0,
            avg_latency_ms: 500,
          },
          {
            id: 30,
            ts: 3,
            success_rate: 100,
            request_count: 1,
            success_count: 1,
            avg_latency_ms: 300,
          },
        ],
      },
    ],
  }
}

describe('mergeRecentUpdates', () => {
  test('appends new probes, drops the oldest, and refreshes rates', () => {
    const result = mergeRecentUpdates(baseData(), {
      cursor: 40,
      groups: {
        vip: [
          {
            id: 40,
            ts: 4,
            success_rate: 100,
            request_count: 1,
            success_count: 1,
            avg_latency_ms: 100,
          },
        ],
      },
    })
    const group = result.data.group_summaries?.[0]
    expect(group?.spark?.map((point) => point.id)).toEqual([20, 30, 40])
    expect(group?.request_count).toBe(3)
    expect(group?.success_rate).toBe(66.67)
    expect(group?.avg_latency_ms).toBe(300)
    expect(result.data.recent_cursor).toBe(40)
    expect(result.unknownGroups).toEqual([])
  })

  test('deduplicates repeated ids and reports unknown groups for full refresh', () => {
    const result = mergeRecentUpdates(baseData(), {
      cursor: 50,
      groups: {
        vip: [{ id: 30, ts: 3, success_rate: 100 }],
        fresh: [{ id: 50, ts: 5, success_rate: 100 }],
      },
    })
    expect(result.data.group_summaries?.[0]?.spark?.map((p) => p.id)).toEqual([
      10, 20, 30,
    ])
    expect(result.data.recent_cursor).toBe(50)
    expect(result.data.summary.avg_tps).toBe(50)
    expect(result.unknownGroups).toEqual(['fresh'])
  })
})
