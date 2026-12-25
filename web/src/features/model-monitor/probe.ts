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
import { toneOf, type MonitorConfig, type MonitorToneKey } from './config'
import type { MonitorRankRow } from './types'

export type ProbeBar = {
  /** 0-100 的百分数，用于柱高 */
  pct: number
  /** 该点自己的档位色 */
  tone: MonitorToneKey
  /** 时间戳（来自真实时序时才有） */
  ts?: number
  /** 该探针代表多少条请求（最近 N 条模式） */
  requestCount?: number
  /** 其中成功的请求数 */
  successCount?: number
  /** 该探针代表的平均延迟（ms） */
  avgLatencyMs?: number
}

/**
 * 计算成功率探针的每一根柱子（spec 186 修正）。
 *
 * 数据来源优先级：
 *   1. `row.spark`（后端 recent_success_series，真实时序）
 *   2. 没有时序时用当前成功率铺满
 *
 * ## 量纲（这里栽过一次坑）
 * 后端 `/api/perf-metrics/summary` 返回的 `success_rate` 与
 * `recent_success_series[].success_rate` 都是 **0-100 的百分数**
 * （见 pkg/perf_metrics：`float64(successCount)/float64(requestCount)*100`）。
 * 早期实现按 0-1 处理并做了 `Math.min(1, rate)` 截断，导致任何 >1 的值
 * 都被压成 100% —— 于是**所有分组探针都是满高绿色**，和旁边显示的
 * 28% / 64% 成功率自相矛盾（用户报「探针还是有问题」）。
 * 现在统一按 0-100 处理，并对 0-1 的旧数据做兼容。
 */

/** 把可能来自 0-1 或 0-100 的成功率统一归一到 0-100。 */
function toPercent(rate: number): number {
  if (!Number.isFinite(rate)) return 0
  const normalized = rate > 1 ? rate : rate * 100
  return Math.max(0, Math.min(100, normalized))
}
export function buildProbeBars(
  row: Pick<MonitorRankRow, 'success_rate' | 'spark'>,
  config: MonitorConfig
): ProbeBar[] {
  const segments = Math.max(2, Math.min(240, config.probe?.count || 12))
  const series = (row.spark ?? []).slice(-segments)

  // 无流量模型（后端 no_traffic，成功率故意置 NaN）：这是「没人用」而不是
  // 「调用失败」，所以整排探针画成中性灰、高度归零，不能按 0% 当成红色故障。
  if (!Number.isFinite(row.success_rate)) {
    return Array.from({ length: segments }, () => ({
      pct: 0,
      tone: 'gray' as MonitorToneKey,
    }))
  }

  // spec 187：始终输出 **固定根数** 的柱子。
  //
  // 此前直接用真实采样点，spark 点数不足时（实测有 9 个模型只有 1 个点、
  // 5 个只有 2 个），低成功率分组就只画出 1~2 根短柱 —— 视觉上「很不正常」，
  // 而且正好集中在黄/红这些矮柱场景，看起来像渲染坏了。
  //
  // 补齐策略：优先用该模型**真实的整体成功率**填补缺口（不编造趋势），
  // 不足部分集中在左侧，与真实时间点（右侧，最新）保持时间顺序。
  const currentRate = Number.isFinite(row.success_rate)
    ? row.success_rate
    : Number.NaN
  const fillRate = Number.isFinite(currentRate) ? currentRate : 0

  const points: Array<{ rate: number; ts?: number }> = []
  if (series.length > 0) {
    const missing = segments - series.length
    for (let i = 0; i < missing; i += 1) {
      points.push({ rate: fillRate })
    }
    for (const point of series) {
      points.push({ rate: point.success_rate, ts: point.ts })
    }
  } else {
    for (let i = 0; i < segments; i += 1) {
      points.push({ rate: fillRate })
    }
  }

  return points.map(({ rate, ts }) => {
    const pct = toPercent(rate)
    return {
      pct,
      tone: toneOf(pct, config),
      ts,
    }
  })
}

/**
 * 按「最近 N 条请求」模式生成分组探针。
 *
 * 后端把最近 N 条请求切成最多 count 段，每段给出一个成功率点（最新在右）。
 * 真实不足 count 段时，左侧补中性灰「无数据」柱，而不是用整组成功率伪造
 * 趋势——有多少样本就显示多少样本。
 */
export function buildSampleProbeBars(
  spark:
    | Array<{
        ts: number
        success_rate: number
        request_count?: number
        success_count?: number
        avg_latency_ms?: number
      }>
    | undefined,
  count: number,
  config: MonitorConfig
): ProbeBar[] {
  const segments = Math.max(2, Math.min(2400, count || 120))
  const series = (spark ?? []).slice(0, segments)
  const bars: ProbeBar[] = []
  const missing = segments - series.length
  for (let i = 0; i < missing; i += 1) {
    bars.push({ pct: 0, tone: 'gray' })
  }
  for (const point of series) {
    const pct = toPercent(point.success_rate)
    const requestCount = Math.max(1, point.request_count ?? 1)
    const successCount =
      point.success_count ??
      Math.round((Math.max(0, Math.min(100, pct)) / 100) * requestCount)
    bars.push({
      pct,
      tone: toneOf(pct, config),
      ts: point.ts,
      requestCount,
      successCount,
      avgLatencyMs: Math.max(0, point.avg_latency_ms ?? 0),
    })
  }
  return bars
}

/**
 * 探针柱高（px）。
 *
 * spec 187：旧下限固定 3px，在 22px 高的探针区里几乎看不见一根短棍。
 * 现在下限取「最大高度的 25%」，保证 0% 的柱子也清晰可见，且任何失败柱子
 * 都不会细到看不出是柱子；满分仍是满高。
 */
export function probeBarHeight(pct: number, maxHeight: number): number {
  const safe = Number.isFinite(pct) ? Math.max(0, Math.min(100, pct)) : 0
  const minHeight = Math.max(4, Math.round(maxHeight * 0.25))
  return Math.max(minHeight, Math.round((safe / 100) * maxHeight))
}


/** 探针明细卡的大致高度（含说明文字），用于判断是否要向上翻转。 */
export const PROBE_CARD_ESTIMATED_HEIGHT = 196

/**
 * 决定探针明细卡向下还是向上弹出。
 * 底部空间不足且上方空间更大时向上弹，避免移动端底部浏览器栏把卡片裁掉。
 */
export function shouldPlaceProbeCardAbove(
  anchorBottom: number,
  viewportHeight: number,
  cardHeight = PROBE_CARD_ESTIMATED_HEIGHT
): boolean {
  const margin = 10
  const spaceBelow = viewportHeight - anchorBottom
  if (spaceBelow >= cardHeight + margin) return false
  const spaceAbove = anchorBottom
  return spaceAbove > spaceBelow
}

/**
 * 计算相邻两次 spark 之间末尾新增了多少根探针。
 * 用于实时更新时只让新增的点从右侧推入、其余整体左移，而不是整排重播入场动画。
 * 没有样本 ID 或找不到上一帧末尾时返回 0（按静态重绘处理）。
 */
export function countAppendedProbes(
  previous: Array<{ id?: number }>,
  next: Array<{ id?: number }>
): number {
  if (previous.length === 0 || next.length === 0) return 0
  let lastId: number | undefined
  for (let i = previous.length - 1; i >= 0; i -= 1) {
    if (typeof previous[i]?.id === 'number') {
      lastId = previous[i].id
      break
    }
  }
  if (lastId === undefined) return 0
  const index = next.findIndex((point) => point.id === lastId)
  if (index < 0) return 0
  return Math.max(0, next.length - index - 1)
}
