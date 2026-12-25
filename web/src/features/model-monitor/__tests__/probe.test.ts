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

import type { MonitorConfig } from '../config'
import {
  buildProbeBars,
  buildSampleProbeBars,
  countAppendedProbes,
  probeBarHeight,
  shouldPlaceProbeCardAbove,
} from '../probe'

const config = {
  thresholds: { green: 90, yellow: 70 },
  probe: { height: 28, width: 5, count: 12 },
} as unknown as MonitorConfig

describe('buildProbeBars', () => {
  test('uses the real recent series when present (0-100 scale)', () => {
    // 后端 recent_success_series 就是 0-100 的百分数，这里必须按原值渲染。
    // 三个真实点右对齐，缺口用整体成功率 50 补齐到 12 根。
    const bars = buildProbeBars(
      {
        success_rate: 50,
        spark: [
          { ts: 1, success_rate: 100 },
          { ts: 2, success_rate: 40 },
          { ts: 3, success_rate: 20 },
        ],
      },
      config
    )
    expect(bars).toHaveLength(12)
    expect(bars.slice(9).map((b) => b.pct)).toEqual([100, 40, 20])
    expect(bars.slice(9).map((b) => b.tone)).toEqual(['green', 'red', 'red'])
    expect(bars.slice(9).map((b) => b.ts)).toEqual([1, 2, 3])
    expect(bars.slice(0, 9).every((b) => b.pct === 50)).toBe(true)
  })

  test('falls back to the current rate without faking a drift (0-100)', () => {
    // 回归 spec 186：28.7% 曾被 Math.min(1, rate) 压成 100%，画出满高绿柱，
    // 和旁边显示的「28.7%」自相矛盾。
    const bars = buildProbeBars({ success_rate: 28.7, spark: [] }, config)
    expect(bars).toHaveLength(12)
    expect(bars.every((b) => b.pct === 28.7)).toBe(true)
    expect(bars.every((b) => b.tone === 'red')).toBe(true)
    // 柱高必须明显低于满高
    expect(probeBarHeight(28.7, 28)).toBeLessThan(probeBarHeight(100, 28) / 2)
  })

  test('a mid-range group renders yellow bars', () => {
    const bars = buildProbeBars({ success_rate: 75, spark: [] }, config)
    expect(bars.every((b) => b.pct === 75)).toBe(true)
    expect(bars.every((b) => b.tone === 'yellow')).toBe(true)
  })

  test('high success model renders green bars at its real level (0-100)', () => {
    const bars = buildProbeBars({ success_rate: 99, spark: [] }, config)
    expect(bars.every((b) => b.pct === 99)).toBe(true)
    expect(bars.every((b) => b.tone === 'green')).toBe(true)
  })

  test('still accepts legacy 0-1 values', () => {
    // 兼容：万一后端改成小数，按 0-1 归一后应是同一个百分数
    const bars = buildProbeBars({ success_rate: 0.287, spark: [] }, config)
    expect(bars.every((b) => b.pct === 28.7)).toBe(true)
    expect(bars.every((b) => b.tone === 'red')).toBe(true)
  })

  test('caps the number of bars at the configured count', () => {
    const spark = Array.from({ length: 40 }, (_, i) => ({
      ts: i,
      success_rate: 50,
    }))
    const bars = buildProbeBars({ success_rate: 50, spark }, config)
    expect(bars).toHaveLength(12)
    // 取最近 12 个点
    expect(bars[0].ts).toBe(28)
  })

  test('always renders the configured bar count even with sparse data', () => {
    // spec 187 回归：实测有 9 个模型只有 1 个 spark 点、5 个只有 2 个，
    // 旧实现直接用真实点数，于是低成功率组只画 1~2 根短柱。
    const onePoint = buildProbeBars(
      { success_rate: 0, spark: [{ ts: 99, success_rate: 0 }] },
      config
    )
    expect(onePoint).toHaveLength(12)
    expect(onePoint.every((b) => b.pct === 0)).toBe(true)

    const twoPoints = buildProbeBars(
      {
        success_rate: 40,
        spark: [
          { ts: 98, success_rate: 100 },
          { ts: 99, success_rate: 20 },
        ],
      },
      config
    )
    expect(twoPoints).toHaveLength(12)
    // 缺口用该模型真实的整体成功率填补，不编造趋势
    expect(twoPoints.slice(0, 10).every((b) => b.pct === 40)).toBe(true)
    // 右侧是真实采样点，保持时间顺序
    expect(twoPoints[10].ts).toBe(98)
    expect(twoPoints[11].ts).toBe(99)
  })

  test('fills gaps with the real overall rate rather than a fake drift', () => {
    const bars = buildProbeBars(
      { success_rate: 62, spark: [{ ts: 5, success_rate: 90 }] },
      config
    )
    expect(bars).toHaveLength(12)
    expect(bars[11].pct).toBe(90)
    expect(bars.slice(0, 11).every((b) => b.pct === 62)).toBe(true)
  })

  test('supports the dense 120-bar group probe strip', () => {
    const denseConfig = {
      ...config,
      probe: { height: 42, width: 3, count: 120 },
    } as MonitorConfig
    const bars = buildProbeBars(
      {
        success_rate: 88,
        spark: [
          { ts: 1, success_rate: 100 },
          { ts: 2, success_rate: 50 },
        ],
      },
      denseConfig
    )
    expect(bars).toHaveLength(120)
    // 真实采样点仍在最右侧，缺口用整组成功率补齐，不编造趋势。
    expect(bars.slice(-2).map((b) => b.pct)).toEqual([100, 50])
    expect(bars.slice(0, 118).every((b) => b.pct === 88)).toBe(true)
  })

  test('renders neutral gray bars for models without traffic', () => {
    // 无流量模型（no_traffic → 成功率 NaN）：柱子归零且是灰色，不能当成红色故障
    const bars = buildProbeBars({ success_rate: Number.NaN, spark: [] }, config)
    expect(bars).toHaveLength(12)
    expect(bars.every((b) => b.pct === 0)).toBe(true)
    expect(bars.every((b) => b.tone === 'gray')).toBe(true)
  })
})

describe('buildSampleProbeBars', () => {
  test('renders real sample chunks on the right and gray placeholders on the left', () => {
    const bars = buildSampleProbeBars(
      [
        { ts: 10, success_rate: 100 },
        { ts: 20, success_rate: 50 },
        { ts: 30, success_rate: 0 },
      ],
      120,
      config
    )
    expect(bars).toHaveLength(120)
    expect(bars.slice(0, 117).every((b) => b.tone === 'gray')).toBe(true)
    expect(bars.slice(117).map((b) => b.pct)).toEqual([100, 50, 0])
    expect(bars.slice(117).map((b) => b.tone)).toEqual(['green', 'red', 'red'])
  })

  test('keeps one bar per aggregated chunk when the strip is full', () => {
    const spark = Array.from({ length: 120 }, (_, i) => ({
      ts: i,
      success_rate: i % 2 === 0 ? 100 : 80,
    }))
    const bars = buildSampleProbeBars(spark, 120, config)
    expect(bars).toHaveLength(120)
    expect(bars[0]).toMatchObject({ pct: 100, ts: 0, tone: 'green' })
    expect(bars[1]).toMatchObject({ pct: 80, ts: 1, tone: 'yellow' })
    expect(bars.some((b) => b.tone === 'gray')).toBe(false)
  })

  test('all bars are gray when there are no samples yet', () => {
    const bars = buildSampleProbeBars([], 120, config)
    expect(bars).toHaveLength(120)
    expect(bars.every((b) => b.tone === 'gray' && b.pct === 0)).toBe(true)
  })

  test('larger tiers really add probes while scarce samples stay gray', () => {
    // 回归：选 360 / 1200 档时不能仍聚合成固定 120 根满条。
    const spark = Array.from({ length: 120 }, (_, i) => ({
      ts: i + 1,
      success_rate: 100,
    }))
    const tier360 = buildSampleProbeBars(spark, 360, config)
    expect(tier360).toHaveLength(360)
    expect(tier360.slice(0, 240).every((b) => b.tone === 'gray')).toBe(true)
    expect(tier360.slice(240)).toHaveLength(120)
    expect(tier360[240]).toMatchObject({ pct: 100, ts: 1, tone: 'green' })

    const tier1200 = buildSampleProbeBars(spark, 1200, config)
    expect(tier1200).toHaveLength(1200)
    expect(tier1200.slice(0, 1080).every((b) => b.tone === 'gray')).toBe(true)
    expect(tier1200.slice(1080)).toHaveLength(120)
    expect(tier1200[1199]).toMatchObject({ pct: 100, ts: 120 })
  })

  test('carries request counts and latency metadata for the probe detail card', () => {
    const bars = buildSampleProbeBars(
      [
        {
          ts: 99,
          success_rate: 66.67,
          request_count: 3,
          success_count: 2,
          avg_latency_ms: 450,
        },
      ],
      2,
      config
    )
    expect(bars[0].tone).toBe('gray')
    expect(bars[1]).toMatchObject({
      ts: 99,
      tone: 'red',
      requestCount: 3,
      successCount: 2,
      avgLatencyMs: 450,
    })
  })

  test('supports up to 2400 probes for the 10x tier', () => {
    const spark = Array.from({ length: 240 }, (_, i) => ({
      ts: i + 1,
      success_rate: 90,
    }))
    expect(buildSampleProbeBars(spark, 2400, config)).toHaveLength(2400)
    expect(buildSampleProbeBars(spark, 9999, config)).toHaveLength(2400)
  })
})

describe('probeBarHeight', () => {
  test('scales with percentage', () => {
    expect(probeBarHeight(100, 28)).toBe(28)
    expect(probeBarHeight(50, 28)).toBe(14)
  })

  test('a zero-rate bar stays clearly visible', () => {
    // spec 187：旧下限 3px 在 22px 探针区里几乎看不见
    const height = probeBarHeight(0, 22)
    expect(height).toBe(Math.round(22 * 0.25))
    expect(height).toBeGreaterThanOrEqual(5)
    expect(probeBarHeight(Number.NaN, 22)).toBe(height)
  })

  test('a failing group is shorter than a healthy one but never invisible', () => {
    const failing = probeBarHeight(28.7, 28)
    const healthy = probeBarHeight(93, 28)
    expect(failing).toBeLessThan(healthy)
    expect(failing).toBeGreaterThanOrEqual(7)
  })
})

describe('countAppendedProbes', () => {
  test('counts newly appended points after the previous tail id', () => {
    expect(
      countAppendedProbes(
        [{ id: 10 }, { id: 20 }, { id: 30 }],
        [{ id: 20 }, { id: 30 }, { id: 40 }, { id: 50 }]
      )
    ).toBe(2)
  })

  test('returns 0 when previous frame is empty, has no ids, or is unrelated', () => {
    expect(countAppendedProbes([], [{ id: 1 }])).toBe(0)
    expect(countAppendedProbes([{}], [{ id: 1 }, { id: 2 }])).toBe(0)
    expect(countAppendedProbes([{ id: 99 }], [{ id: 1 }, { id: 2 }])).toBe(0)
  })
})

describe('shouldPlaceProbeCardAbove', () => {
  test('opens downward when there is enough room below the strip', () => {
    expect(shouldPlaceProbeCardAbove(200, 800)).toBe(false)
  })

  test('flips upward for strips near the bottom of a mobile viewport', () => {
    expect(shouldPlaceProbeCardAbove(690, 720)).toBe(true)
    expect(shouldPlaceProbeCardAbove(600, 720)).toBe(true)
  })

  test('keeps downward if upward space is even smaller', () => {
    expect(shouldPlaceProbeCardAbove(60, 200)).toBe(false)
  })
})
