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
import { describe, expect, test } from 'vitest'

import { toneOf } from '../config'
import {
  groupRows,
  groupRowsFromBackend,
  groupRowsScoped,
  sortGroups,
  UNGROUPED_KEY,
} from '../group-rows'
import type { MonitorRankRow } from '../types'

function row(
  model: string,
  groups: string[],
  success: number,
  requests = 100
): MonitorRankRow {
  return {
    rank: 0,
    model_name: model,
    groups,
    type: 'chat',
    avg_ttft_ms: 1000,
    avg_latency_ms: 2000,
    success_rate: success,
    avg_tps: 50,
    request_count: requests,
    overall_score: 50,
    probe: 'ok',
    level: 'good',
  }
}

describe('groupRows', () => {
  test('places each model under every group it really served', () => {
    const groups = groupRows([
      row('m1', ['free', 'vip'], 0.99),
      row('m2', ['free'], 0.5),
    ])
    const byName = new Map(groups.map((g) => [g.group, g]))

    expect([...byName.keys()]).toEqual(['free', 'vip'])
    expect(byName.get('free')?.rows.map((r) => r.model_name)).toEqual([
      'm1',
      'm2',
    ])
    expect(byName.get('vip')?.rows.map((r) => r.model_name)).toEqual(['m1'])
  })

  test('never drops a model that has no group attribution', () => {
    const groups = groupRows([row('orphan', [], 0.9)])
    expect(groups).toHaveLength(1)
    expect(groups[0].group).toBe(UNGROUPED_KEY)
    expect(groups[0].rows[0].model_name).toBe('orphan')
  })

  test('weights group success rate by request volume', () => {
    // 大流量模型权重更高，分组成功率应贴近它而不是简单平均。
    const groups = groupRows([
      row('heavy', ['free'], 0.99, 1000),
      row('light', ['free'], 0.1, 1),
    ])
    const free = groups.find((g) => g.group === 'free')
    expect(free?.avgSuccessRate).toBeGreaterThan(0.9)
    expect(free?.avgSuccessRate).toBeLessThan(0.99)
  })

  test('derives the group probe from the weighted success rate', () => {
    const healthy = groupRows([
      row('a', ['free'], 0.99),
      row('b', ['free'], 0.98),
    ])
    expect(healthy[0].probe).toBe('ok')

    const broken = groupRows([row('a', ['free'], 0.1)])
    expect(broken[0].probe).toBe('down')
  })

  test('sorts groups by name for stable rendering', () => {
    const groups = groupRows([row('m', ['zeta'], 1), row('m2', ['alpha'], 1)])
    expect(groups.map((g) => g.group)).toEqual(['alpha', 'zeta'])
  })
})

describe('groupRows with exclusions (spec 180)', () => {
  test('drops excluded groups entirely', () => {
    const groups = groupRows(
      [row('m1', ['free', 'internal'], 0.99), row('m2', ['free'], 0.9)],
      ['internal']
    )
    expect(groups.map((g) => g.group)).toEqual(['free'])
  })

  test('treats whitespace-padded exclusions as matching', () => {
    const groups = groupRows([row('m1', ['free'], 0.9)], ['  free  '])
    expect(groups).toHaveLength(0)
  })
})

describe('sortGroups (spec 180)', () => {
  function groupOf(name: string, success: number, ttft: number, tps: number) {
    return groupRows([row(name, [name], success)]).map((g) => ({
      ...g,
      avgTtftMs: ttft,
      avgTps: tps,
      overallScore: success * 100 - ttft / 100 + tps / 100,
    }))[0]
  }

  const groups = [
    groupOf('a', 0.5, 3000, 10),
    groupOf('b', 0.99, 1000, 100),
    groupOf('c', 0.8, 2000, 50),
  ]

  test('sorts by success rate descending', () => {
    const sorted = sortGroups(groups, 'success_rate', 'desc')
    expect(sorted.map((g) => g.group)).toEqual(['b', 'c', 'a'])
  })

  test('sorts by latency ascending (lower is better)', () => {
    const sorted = sortGroups(groups, 'latency', 'asc')
    expect(sorted.map((g) => g.group)).toEqual(['b', 'c', 'a'])
  })

  test('sorts by throughput descending', () => {
    const sorted = sortGroups(groups, 'throughput', 'desc')
    expect(sorted.map((g) => g.group)).toEqual(['b', 'c', 'a'])
  })

  test('keeps groups without data at the end', () => {
    const noData = groupRows([row('m', [], 0.9)]).map((g) => ({
      ...g,
      avgTtftMs: Number.NaN,
      overallScore: 0,
    }))
    const sorted = sortGroups([noData[0], groups[1]], 'latency', 'asc')
    expect(sorted[0].group).toBe('b')
    expect(sorted.at(-1)?.group).toBe(UNGROUPED_KEY)
  })
})

describe('group sparkline (spec 180)', () => {
  test('merges member series by timestamp with request weighting', () => {
    const heavy: MonitorRankRow = {
      ...row('heavy', ['free'], 0.99, 100),
      spark: [{ ts: 1, success_rate: 1 }],
    }
    const light: MonitorRankRow = {
      ...row('light', ['free'], 0, 1),
      spark: [{ ts: 1, success_rate: 0 }],
    }
    const free = groupRows([heavy, light]).find((g) => g.group === 'free')
    expect(free?.spark).toHaveLength(1)
    // 大流量模型的 100% 应该主导该时间点
    expect(free?.spark[0].success_rate).toBeGreaterThan(0.9)
  })
})

describe('TTFT aggregation (spec 182)', () => {
  test('averages TTFT only over models that report it', () => {
    // TTS / 图片类模型不上报首字延迟，不能把它们算进分母稀释结果。
    const groups = groupRows([
      { ...row('chat-a', ['free'], 0.9, 100), avg_ttft_ms: 1000 },
      { ...row('tts-b', ['free'], 0.9, 100), avg_ttft_ms: 0 },
    ])
    expect(groups[0].avgTtftMs).toBeCloseTo(1000, 0)
  })

  test('returns NaN when no member reports TTFT', () => {
    const groups = groupRows([
      { ...row('tts-only', ['free'], 0.9, 10), avg_ttft_ms: 0 },
    ])
    expect(Number.isNaN(groups[0].avgTtftMs)).toBe(true)
  })

  test('weights TTFT by request volume', () => {
    const groups = groupRows([
      { ...row('heavy', ['free'], 0.9, 900), avg_ttft_ms: 2000 },
      { ...row('light', ['free'], 0.9, 100), avg_ttft_ms: 500 },
    ])
    // 大流量模型权重更高，结果应贴近 2000 而非简单平均 1250
    expect(groups[0].avgTtftMs).toBeGreaterThan(1800)
  })
})

describe('probe spark reflects reality (spec 182)', () => {
  test('keeps real per-point rates so high-success groups render green', () => {
    // 90% 成功率：柱高应围绕 0.9，而不是被 drift 拉满
    const withSpark: MonitorRankRow = {
      ...row('m', ['free'], 0.9),
      spark: [
        { ts: 1, success_rate: 0.9 },
        { ts: 2, success_rate: 0.92 },
        { ts: 3, success_rate: 0.88 },
      ],
    }
    const free = groupRows([withSpark]).find((g) => g.group === 'free')
    expect(free?.spark.map((p) => p.success_rate)).toEqual([0.9, 0.92, 0.88])
  })
})

describe('toneOf scale normalization (spec 182)', () => {
  // 后台按百分数配置阈值（90 = 90%），而调用方有的传 0-1、有的传 0-100。
  const cfg = {
    thresholds: { green: 90, yellow: 70 },
    tones: { green: 'emerald', yellow: 'amber', red: 'red', gray: 'slate' },
  } as never

  test('treats 0-1 rates against percentage thresholds', () => {
    expect(toneOf(0.92, cfg)).toBe('green')
    expect(toneOf(0.75, cfg)).toBe('yellow')
    expect(toneOf(0.4, cfg)).toBe('red')
  })

  test('treats 0-100 rates the same way', () => {
    expect(toneOf(92, cfg)).toBe('green')
    expect(toneOf(75, cfg)).toBe('yellow')
    expect(toneOf(40, cfg)).toBe('red')
  })

  test('models without traffic use the neutral gray tone instead of red', () => {
    // 没人用 ≠ 调用失败：不能显示成红色告警态
    expect(toneOf(Number.NaN, cfg)).toBe('gray')
  })
})

describe('groupRowsScoped', () => {
  test('keeps member status series and group health weighted by actual requests', () => {
    const groups = groupRowsScoped([
      {
        group: 'vip',
        model_count: 2,
        request_count: 10,
        success_rate: 90,
        avg_latency_ms: 1000,
        avg_ttft_ms: 500,
        avg_tps: 20,
        spark: [{ ts: 3600, success_rate: 90 }],
        models: [
          {
            model_name: 'heavy',
            request_count: 9,
            success_rate: 100,
            avg_latency_ms: 1000,
            avg_ttft_ms: 500,
            avg_tps: 20,
            recent_success_series: [{ ts: 3600, success_rate: 100 }],
          },
          {
            model_name: 'light',
            request_count: 1,
            success_rate: 0,
            avg_latency_ms: 1000,
            avg_ttft_ms: 500,
            avg_tps: 20,
            recent_success_series: [{ ts: 3600, success_rate: 0 }],
          },
        ],
      },
    ])

    expect(groups[0].avgSuccessRate).toBe(90)
    expect(groups[0].spark).toEqual([{ ts: 3600, success_rate: 90 }])
    expect(groups[0].rows.map((row) => row.spark)).toEqual([
      [{ ts: 3600, success_rate: 100 }],
      [{ ts: 3600, success_rate: 0 }],
    ])
  })

  test('keeps groups with no requests unknown and uncolored', () => {
    const groups = groupRowsScoped([
      {
        group: 'idle',
        model_count: 1,
        request_count: 0,
        success_rate: 0,
        avg_latency_ms: 0,
        avg_ttft_ms: 0,
        avg_tps: 0,
        models: [
          {
            model_name: 'idle-model',
            request_count: 0,
            success_rate: 0,
            avg_latency_ms: 0,
            avg_ttft_ms: 0,
            avg_tps: 0,
          },
        ],
      },
    ])

    expect(groups[0].probe).toBe('unknown')
    expect(Number.isNaN(groups[0].avgSuccessRate)).toBe(true)
    expect(Number.isNaN(groups[0].rows[0].success_rate)).toBe(true)
    expect(groups[0].rows[0].level).toBe('unknown')
  })

  const scoped = [
    {
      group: 'Deepseek 管房',
      model_count: 1,
      request_count: 9,
      success_rate: 100,
      avg_latency_ms: 2000,
      avg_ttft_ms: 800,
      avg_tps: 10,
      models: [
        {
          model_name: 'deepseek-v4.1-flash',
          request_count: 9,
          success_rate: 100,
          avg_latency_ms: 2000,
          avg_ttft_ms: 800,
          avg_tps: 10,
        },
      ],
    },
    {
      group: 'Deepseek 低价',
      model_count: 1,
      request_count: 12000,
      success_rate: 96,
      avg_latency_ms: 6000,
      avg_ttft_ms: 500,
      avg_tps: 130,
      models: [
        {
          model_name: 'deepseek-v4.1-flash',
          request_count: 12000,
          success_rate: 96,
          avg_latency_ms: 6000,
          avg_ttft_ms: 500,
          avg_tps: 130,
        },
      ],
    },
  ]

  test('keeps each group on its own traffic instead of the model total', () => {
    const groups = groupRowsScoped(scoped)
    const byName = new Map(groups.map((g) => [g.group, g]))
    expect(byName.get('Deepseek 管房')?.requestCount).toBe(9)
    expect(byName.get('Deepseek 管房')?.rows).toHaveLength(1)
    expect(byName.get('Deepseek 管房')?.avgSuccessRate).toBe(100)
    expect(byName.get('Deepseek 低价')?.requestCount).toBe(12000)
    expect(byName.get('Deepseek 低价')?.avgTps).toBe(130)
  })

  test('drops groups whose members are filtered out by search/type', () => {
    expect(
      groupRowsScoped(scoped, [], { visibleModels: new Set() })
    ).toHaveLength(0)
    const onlyOne = groupRowsScoped(scoped, [], {
      visibleModels: new Set(['deepseek-v4.1-flash']),
    })
    expect(onlyOne).toHaveLength(2)
  })

  test('honours excluded groups', () => {
    const groups = groupRowsScoped(scoped, ['Deepseek 低价'])
    expect(groups.map((g) => g.group)).toEqual(['Deepseek 管房'])
  })
})

describe('groupRowsFromBackend', () => {
  test('trusts backend group totals and preserves sample probe series', () => {
    const groups = groupRowsFromBackend(
      [
        {
          group: 'vip',
          model_count: 2,
          request_count: 360,
          success_rate: 96.5,
          avg_latency_ms: 1200,
          avg_ttft_ms: 300,
          avg_tps: 88.8,
          spark: [
            { ts: 1, success_rate: 100 },
            { ts: 2, success_rate: 0 },
          ],
          models: [
            {
              model_name: 'a',
              request_count: 100,
              success_rate: 50,
              avg_latency_ms: 100,
              avg_ttft_ms: 50,
              avg_tps: 10,
            },
          ],
        },
        {
          group: 'hidden',
          model_count: 1,
          request_count: 10,
          success_rate: 100,
          avg_latency_ms: 100,
          avg_ttft_ms: 50,
          avg_tps: 10,
          models: [],
        },
      ],
      ['hidden']
    )
    expect(groups).toHaveLength(1)
    expect(groups[0]).toMatchObject({
      group: 'vip',
      modelCount: 2,
      requestCount: 360,
      avgSuccessRate: 96.5,
      avgLatencyMs: 1200,
      avgTps: 88.8,
    })
    expect(groups[0].spark).toHaveLength(2)
  })
})
