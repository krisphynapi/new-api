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
import {
  PROBE_MIN_SAMPLES,
  type MonitorGroupSummary,
  type MonitorSparkPoint,
  type MonitorMetricKey,
  type MonitorRankRow,
  type ProbeStatus,
} from './types'

/** 一个分组的聚合视图（spec 178/180）。 */
export type GroupSummary = {
  cacheHitRate?: number | null
  group: string
  /** 该分组下真实有调用记录的模型。 */
  rows: MonitorRankRow[]
  modelCount: number
  avgSuccessRate: number
  avgTtftMs: number
  avgLatencyMs: number
  avgTps: number
  requestCount: number
  /** 分组探针：按成员模型的成功率加权，与单个模型同一套判定。 */
  probe: ProbeStatus
  /** 分组级成功率探针条（spec 180）：与模型卡片同款。 */
  spark: MonitorSparkPoint[]
  /** 分组综合分 0-100（与排行榜同口径）。 */
  overallScore: number
}

/** 没有分组归属的模型单独归入这一组，避免「无处安放」而丢失。 */
export const UNGROUPED_KEY = '__ungrouped__'

type Level = 'excellent' | 'good' | 'warning' | 'critical' | 'unknown'

function levelOf(successRate: number, requestCount = 0): Level {
  if (requestCount <= 0 || requestCount < PROBE_MIN_SAMPLES) return 'unknown'
  if (!Number.isFinite(successRate)) return 'unknown'
  const pct = successRate <= 1 ? successRate * 100 : successRate
  if (pct >= 95) return 'excellent'
  if (pct >= 80) return 'good'
  if (pct >= 50) return 'warning'
  return 'critical'
}

function probeOf(level: string): ProbeStatus {
  if (level === 'excellent' || level === 'good') return 'ok'
  if (level === 'warning') return 'degraded'
  if (level === 'critical') return 'down'
  return 'unknown'
}

/** 分组综合分：成功率 50% + 延迟 30% + 吞吐 20%，与排行榜权重一致。 */
function overallScoreOf(
  successRate: number,
  latencyMs: number,
  tps: number
): number {
  if (!Number.isFinite(successRate)) return 0
  const successPct = successRate <= 1 ? successRate * 100 : successRate
  const successPart = (Math.max(0, Math.min(100, successPct)) / 100) * 0.5
  const latencyPart = latencyMs > 0 ? Math.min(1, 3000 / latencyMs) * 0.3 : 0
  const tpsPart = tps > 0 ? Math.min(1, tps / 200) * 0.2 : 0
  return Math.round((successPart + latencyPart + tpsPart) * 100)
}

/**
 * 直接使用后端分组口径的最终汇总（最近 N 条请求模式）。
 *
 * 页码已不做搜索/类型筛选，无需再按成员模型重新加权；直接保留后端算好的
 * 分组成功率/延迟/吞吐（尤其是吞吐必须按 token/时间汇总，不能平均各模型 TPS）。
 */
export function groupRowsFromBackend(
  groups: MonitorGroupSummary[],
  excludedGroups: string[] = []
): GroupSummary[] {
  const excluded = new Set(
    excludedGroups.map((group) => group.trim()).filter(Boolean)
  )
  const summaries: GroupSummary[] = []
  for (const raw of groups) {
    const group = (raw.group ?? '').trim()
    if (!group || excluded.has(group)) continue
    const requestCount = raw.request_count ?? 0
    const avgSuccessRate = raw.success_rate
    const avgLatencyMs = raw.avg_latency_ms ?? 0
    const avgTps = raw.avg_tps ?? 0
    summaries.push({
      group,
      rows: [],
      modelCount: raw.model_count ?? raw.models?.length ?? 0,
      avgSuccessRate,
      avgTtftMs: raw.avg_ttft_ms ?? 0,
      avgLatencyMs,
      avgTps,
      requestCount,
      probe: probeOf(levelOf(avgSuccessRate, requestCount)),
      spark: Array.isArray(raw.spark) ? raw.spark : [],
      overallScore: overallScoreOf(avgSuccessRate, avgLatencyMs, avgTps),
    })
  }
  return summaries.sort((a, b) => a.group.localeCompare(b.group))
}

/**
 * 按真实分组聚合模型（spec 178/180）。
 *
 * 数据真实性要求：
 *   - 分组只来自后端返回的 `row.groups`（perf_metrics 里真实发生过调用的分组）；
 *   - 一个模型属于多个分组时，在每个分组下各出现一次；
 *   - 完全没有分组归属的模型归入「未分组」，不会被悄悄丢弃；
 *   - 被管理员排除的分组整个不出现（excludedGroups）。
 */
export function groupRows(
  rows: MonitorRankRow[],
  excludedGroups: string[] = []
): GroupSummary[] {
  const excluded = new Set(
    excludedGroups.map((group) => group.trim()).filter(Boolean)
  )
  const buckets = new Map<string, MonitorRankRow[]>()
  for (const row of rows) {
    const groups = row.groups?.length ? row.groups : [UNGROUPED_KEY]
    for (const group of groups) {
      const key = group || UNGROUPED_KEY
      if (excluded.has(key)) continue
      const bucket = buckets.get(key)
      if (bucket) bucket.push(row)
      else buckets.set(key, [row])
    }
  }

  const summaries: GroupSummary[] = []
  for (const [group, members] of buckets) {
    // 请求量加权：避免低调用量模型的极端值主导分组指标。
    let weightedSuccess = 0
    let weightedTtft = 0
    let weightedLatency = 0
    let weightedTps = 0
    // TTFT 有独立分母：不是所有模型都上报首字延迟（如 TTS、图片），
    // 若沿用成功率的 weightTotal，含无 TTFT 模型的分组会被整体稀释。
    let ttftWeight = 0
    let weightTotal = 0
    let latencyWeight = 0
    let tpsWeight = 0
    let requestCount = 0
    for (const row of members) {
      const weight = row.request_count > 0 ? row.request_count : 1
      if (Number.isFinite(row.success_rate)) {
        weightedSuccess += row.success_rate * weight
        weightTotal += weight
      }
      if (row.avg_ttft_ms > 0) {
        weightedTtft += row.avg_ttft_ms * weight
        ttftWeight += weight
      }
      if (row.avg_latency_ms > 0) {
        weightedLatency += row.avg_latency_ms * weight
        latencyWeight += weight
      }
      if (row.avg_tps > 0) {
        weightedTps += row.avg_tps * weight
        tpsWeight += weight
      }
      requestCount += row.request_count
    }
    const avgSuccessRate =
      weightTotal > 0 ? weightedSuccess / weightTotal : Number.NaN
    const avgLatencyMs =
      latencyWeight > 0 ? weightedLatency / latencyWeight : Number.NaN
    const avgTps = tpsWeight > 0 ? weightedTps / tpsWeight : Number.NaN
    const avgTtftMs = ttftWeight > 0 ? weightedTtft / ttftWeight : Number.NaN

    // 分组探针条：把所有成员模型的时序按时间戳合并，同一时刻取请求量加权均值。
    const byTs = new Map<number, { weighted: number; weight: number }>()
    for (const row of members) {
      const weight = row.request_count > 0 ? row.request_count : 1
      for (const point of row.spark ?? []) {
        const bucket = byTs.get(point.ts)
        if (bucket) {
          bucket.weighted += point.success_rate * weight
          bucket.weight += weight
        } else {
          byTs.set(point.ts, {
            weighted: point.success_rate * weight,
            weight,
          })
        }
      }
    }
    const spark = [...byTs.entries()]
      .sort((a, b) => a[0] - b[0])
      .slice(-40)
      .map(([ts, bucket]) => ({
        ts,
        success_rate: bucket.weight > 0 ? bucket.weighted / bucket.weight : 0,
      }))

    summaries.push({
      group,
      rows: members,
      modelCount: members.length,
      avgSuccessRate,
      avgTtftMs,
      avgLatencyMs,
      avgTps,
      requestCount,
      probe: probeOf(levelOf(avgSuccessRate, requestCount)),
      spark,
      overallScore: overallScoreOf(avgSuccessRate, avgLatencyMs, avgTps),
    })
  }

  return summaries.sort((a, b) => a.group.localeCompare(b.group))
}

/** 按当前排行榜指标给分组排序（spec 180）。 */
export function sortGroups(
  groups: GroupSummary[],
  metric: MonitorMetricKey,
  direction: 'asc' | 'desc'
): GroupSummary[] {
  const value = (group: GroupSummary): number => {
    switch (metric) {
      case 'success_rate':
        return group.avgSuccessRate
      case 'latency':
        // 首字延迟优先，退化到总延迟。
        return Number.isFinite(group.avgTtftMs)
          ? group.avgTtftMs
          : group.avgLatencyMs
      case 'throughput':
        return group.avgTps
      default:
        return group.overallScore
    }
  }
  return [...groups].sort((a, b) => {
    const left = value(a)
    const right = value(b)
    // 没有数据的分组恒排在最后，避免「—」参与比较得到错误顺序。
    if (!Number.isFinite(left) && !Number.isFinite(right)) return 0
    if (!Number.isFinite(left)) return 1
    if (!Number.isFinite(right)) return -1
    return direction === 'asc' ? left - right : right - left
  })
}

/**
 * spec 181：用后端下发的分组口径数据构造分组视图。
 *
 * 与 groupRows 的区别：成员行里的成功率/延迟/吞吐只统计该分组内的调用，
 * 「分组 A 的真实 9 次」不会再被模型在其他分组（低价/高速/Rice）的
 * 12,000 次调用污染。visibleModels 沿用当前搜索/类型/榜单条件的过滤结果。
 */
export function groupRowsScoped(
  groups: MonitorGroupSummary[],
  excludedGroups: string[] = [],
  options: {
    visibleModels?: Set<string>
    typeOf?: (modelName: string) => MonitorRankRow['type']
  } = {}
): GroupSummary[] {
  const excluded = new Set(
    excludedGroups.map((group) => group.trim()).filter(Boolean)
  )
  const visible = options.visibleModels
  const typeOf = options.typeOf ?? (() => 'chat' as MonitorRankRow['type'])
  const summaries: GroupSummary[] = []

  for (const raw of groups) {
    const group = (raw.group ?? '').trim()
    if (!group || excluded.has(group)) continue
    if (!Array.isArray(raw.models)) continue

    const members = raw.models.filter((m) =>
      visible ? visible.has(m.model_name) : true
    )
    if (members.length === 0) continue

    const rows: MonitorRankRow[] = members
      .map((m) => {
        const requestCount = m.request_count ?? 0
        const successRate = requestCount > 0 ? m.success_rate : Number.NaN
        const level = levelOf(successRate, requestCount)
        return {
          rank: 0,
          model_name: m.model_name,
          groups: [group],
          group,
          type: typeOf(m.model_name),
          avg_ttft_ms: m.avg_ttft_ms ?? 0,
          avg_latency_ms: m.avg_latency_ms ?? 0,
          success_rate: successRate,
          avg_tps: m.avg_tps ?? 0,
          request_count: requestCount,
          overall_score: overallScoreOf(
            successRate,
            m.avg_latency_ms ?? 0,
            m.avg_tps ?? 0
          ),
          probe: probeOf(level),
          level,
          spark: m.recent_success_series ?? [],
        }
      })
      .sort((a, b) =>
        b.request_count === a.request_count
          ? a.model_name.localeCompare(b.model_name)
          : b.request_count - a.request_count
      )

    // 分组指标用组内成员的组内口径重新加权：搜索/类型/榜单条件过滤成员后，
    // 分母必须跟着变，不能直接抄后端的整组汇总。
    let weightedSuccess = 0
    let weightedTtft = 0
    let weightedLatency = 0
    let weightedTps = 0
    let ttftWeight = 0
    let weightTotal = 0
    let latencyWeight = 0
    let tpsWeight = 0
    let requestCount = 0
    for (const row of rows) {
      const weight = row.request_count > 0 ? row.request_count : 1
      if (Number.isFinite(row.success_rate)) {
        weightedSuccess += row.success_rate * weight
        weightTotal += weight
      }
      if (row.avg_ttft_ms > 0) {
        weightedTtft += row.avg_ttft_ms * weight
        ttftWeight += weight
      }
      if (row.avg_latency_ms > 0) {
        weightedLatency += row.avg_latency_ms * weight
        latencyWeight += weight
      }
      if (row.avg_tps > 0) {
        weightedTps += row.avg_tps * weight
        tpsWeight += weight
      }
      requestCount += row.request_count
    }

    const avgSuccessRate =
      weightTotal > 0 ? weightedSuccess / weightTotal : Number.NaN
    const avgLatencyMs =
      latencyWeight > 0 ? weightedLatency / latencyWeight : Number.NaN
    const avgTps = tpsWeight > 0 ? weightedTps / tpsWeight : Number.NaN
    const avgTtftMs = ttftWeight > 0 ? weightedTtft / ttftWeight : Number.NaN

    summaries.push({
      group,
      rows,
      modelCount: rows.length,
      avgSuccessRate,
      avgTtftMs,
      avgLatencyMs,
      avgTps,
      requestCount,
      probe: probeOf(levelOf(avgSuccessRate, requestCount)),
      spark: Array.isArray(raw.spark) ? raw.spark : [],
      overallScore: overallScoreOf(avgSuccessRate, avgLatencyMs, avgTps),
    })
  }

  return summaries.sort((a, b) => a.group.localeCompare(b.group))
}
