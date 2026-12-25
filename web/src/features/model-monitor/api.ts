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
*/
import {
  getPerfMetrics,
  getPerfMetricsRecentUpdates,
  getPerfMetricsSampleSummary,
} from '@/features/performance-metrics/api'
import { api } from '@/lib/http-client'
import { requireServerSuccess } from '@/lib/server-error-message'

import type { MonitorRankConfig } from './config'
import {
  PROBE_MIN_SAMPLES,
  type MonitorData,
  type MonitorMetricKey,
  type MonitorRankRow,
  type MonitorRecentUpdates,
  type MonitorTimeWindow,
} from './types'

/**
 * 拉取单个模型的时序数据（首字延迟/吞吐/成功率），用于展开卡片的曲线图。
 * 数据来自 /api/perf-metrics（含 avg_ttft_ms 首字延迟、avg_tps 吞吐）。
 */
export type ModelSeries = {
  model_name: string
  points: Array<{
    ts: number
    avg_ttft_ms: number
    avg_latency_ms: number
    success_rate: number
    avg_tps: number
  }>
}

export async function getModelSeries(
  modelName: string,
  window: MonitorTimeWindow,
  group?: string
): Promise<ModelSeries> {
  try {
    const payload = await requireServerSuccess(
      await getPerfMetrics(modelName, window, group)
    )
    const series = payload.data.series ?? []
    return {
      model_name: modelName,
      points: series.map((p) => ({
        ts: p.ts,
        avg_ttft_ms: p.avg_ttft_ms ?? 0,
        avg_latency_ms: p.avg_latency_ms ?? 0,
        success_rate: p.success_rate ?? 0,
        avg_tps: p.avg_tps ?? 0,
      })),
    }
  } catch {
    return { model_name: modelName, points: [] }
  }
}

/**
 * 拉取 perf-metrics 汇总，并转换成「模型监控」的模型探针数据。
 *
 * 复用后端现成的成功率/延迟/吞吐字段，无需新增后端接口。
 * 每个模型一个探针条目，由前端计算综合分与探针状态。
 */
/**
 * spec 180：读取「不参与模型监控的分组」列表。
 * 该配置存于分组设置（group_ratio_setting），由 /api/pricing 顺带下发。
 */
export async function getMonitorExcludedGroups(): Promise<string[]> {
  try {
    const res = await api.get<{ monitor_excluded_groups?: string[] }>(
      '/api/pricing'
    )
    const list = res.data?.monitor_excluded_groups
    return Array.isArray(list)
      ? list.map((group) => String(group).trim()).filter(Boolean)
      : []
  } catch {
    return []
  }
}

export async function getModelMonitor(
  samples: number,
  probeCount: number
): Promise<MonitorData> {
  const payload = await requireServerSuccess(
    await getPerfMetricsSampleSummary(samples, probeCount)
  )

  const models = payload.data.models ?? []
  const rows: MonitorRankRow[] = models
    .filter((m) => m && typeof m.model_name === 'string')
    .map(toRankRow)

  const n = rows.length
  const ok = rows.filter((r) => r.probe === 'ok').length
  const degraded = rows.filter((r) => r.probe === 'degraded').length
  const down = rows.filter((r) => r.probe === 'down').length
  const unknown = rows.filter((r) => r.probe === 'unknown').length
  const totalRequests = models.reduce(
    (sum, model) => sum + (model.request_count ?? 0),
    0
  )

  const latVals = rows
    .filter((r) => r.avg_latency_ms > 0)
    .map((r) => r.avg_latency_ms)
  const tpsVals = rows.filter((r) => r.avg_tps > 0).map((r) => r.avg_tps)
  const srVals = rows
    .filter((r) => Number.isFinite(r.success_rate))
    .map((r) => r.success_rate)

  // The backend summary is request-weighted across every bucket. A plain mean
  // of per-model rates overweights models that only served one request.
  const backendSummary = payload.data.summary

  return {
    sample_limit: payload.data.sample_limit ?? samples,
    probe_count: payload.data.probe_count ?? probeCount,
    recent_cursor: payload.data.recent_cursor ?? 0,
    fetched_at: Date.now(),
    summary: {
      total_models: n,
      total_requests: totalRequests,
      ok_count: ok,
      degraded_count: degraded,
      down_count: down,
      unknown_count: unknown,
      avg_success_rate: backendSummary?.success_rate ?? avg(srVals),
      avg_latency_ms: backendSummary?.avg_latency_ms ?? avg(latVals),
      avg_tps: backendSummary?.avg_tps ?? avg(tpsVals),
    },
    rows,
    // spec 181：分组卡片改用后端分组口径数据（只统计组内调用），
    // 不再由前端把模型级合计摊进每个分组。
    group_summaries: Array.isArray(payload.data.groups)
      ? payload.data.groups
      : [],
  }
}

/** 拉取最近样本增量：游标之后的新请求，用于探针实时向左推进。 */
export async function getRecentUpdates(
  samples: number,
  since: number
): Promise<MonitorRecentUpdates> {
  const payload = await requireServerSuccess(
    await getPerfMetricsRecentUpdates(samples, since)
  )
  return {
    cursor: payload.data.cursor ?? since,
    groups: payload.data.groups ?? {},
  }
}

/** 计算单模型综合分（成功率权重最高，延迟越低越好，吞吐越高越好） */
function overallScore(m: {
  success_rate?: number | null
  avg_latency_ms?: number | null
  avg_tps?: number | null
}): number {
  const sr = clamp01(normalizeRate(m.success_rate))
  const lat =
    m.avg_latency_ms && m.avg_latency_ms > 0
      ? Math.min(1, 3000 / m.avg_latency_ms)
      : 0
  const tps = m.avg_tps && m.avg_tps > 0 ? Math.min(1, m.avg_tps / 200) : 0
  // 成功率 0.5 + 延迟 0.3 + 吞吐 0.2
  return Math.round((sr * 0.5 + lat * 0.3 + tps * 0.2) * 100)
}

function toRankRow(m: {
  model_name: string
  type?: 'chat' | 'image' | 'audio' | 'video' | 'other'
  groups?: string[] | null
  avg_ttft_ms?: number | null
  success_rate?: number | null
  avg_latency_ms?: number | null
  avg_tps?: number | null
  request_count?: number | null
  no_traffic?: boolean
  recent_success_series?: Array<{ ts: number; success_rate: number }>
}): MonitorRankRow {
  // Models served by a group but with no requests in the window come back with
  // no_traffic: keep them in the list, with unknown status instead of 0%.
  const successRate = m.no_traffic ? Number.NaN : (m.success_rate ?? Number.NaN)
  const requestCount = m.request_count ?? 0
  const level = levelOf(successRate, requestCount)
  return {
    rank: 0,
    model_name: m.model_name,
    // spec 178：分组来自后端 perf_metrics 的实际调用量，保证分组下展示的模型真实存在。
    groups: Array.isArray(m.groups) ? m.groups : [],
    type: m.type ?? 'chat',
    avg_ttft_ms: m.avg_ttft_ms ?? 0,
    avg_latency_ms: m.avg_latency_ms ?? 0,
    success_rate: successRate,
    avg_tps: m.avg_tps ?? 0,
    request_count: requestCount,
    overall_score: overallScore(m),
    probe: probeOf(level),
    level,
    spark: m.recent_success_series ?? [],
  }
}

function avg(vals: number[]): number {
  if (vals.length === 0) return Number.NaN
  const sum = vals.reduce((a, b) => a + b, 0)
  return sum / vals.length
}

function clamp01(v: number): number {
  if (!Number.isFinite(v)) return 0
  return Math.max(0, Math.min(1, v))
}

/** 成功率 0-100 归一化到 0-1；兼容后端历史上偶尔出现的 0-1 值 */
function normalizeRate(rate?: number | null): number {
  if (rate == null || !Number.isFinite(rate)) return 0
  const pct = rate <= 1 ? rate * 100 : rate
  return clamp01(pct / 100)
}

type Level = MonitorRankRow['level']

/** 复用 New API 原生成功率分级，保证探针状态与整体风格一致 */
function levelOf(rate?: number | null, requestCount = 0): Level {
  if (requestCount <= 0 || requestCount < PROBE_MIN_SAMPLES) return 'unknown'
  if (rate == null || !Number.isFinite(rate)) return 'unknown'
  const pct = rate <= 1 ? rate * 100 : rate
  if (pct >= 100) return 'excellent'
  if (pct >= 90) return 'good'
  if (pct >= 70) return 'warning'
  return 'critical'
}

function probeOf(level: Level): MonitorRankRow['probe'] {
  switch (level) {
    case 'excellent':
    case 'good':
      return 'ok'
    case 'warning':
      return 'degraded'
    case 'critical':
      return 'down'
    default:
      return 'unknown'
  }
}

/**
 * 综合榜评分：成功率越高、延迟越低、吞吐越高，各分项归一化后按权重加权。
 * 权重由「监控管理 → 综合榜」配置，三项权重之和不必为 100。
 */
export function overallScoreWithWeights(
  row: MonitorRankRow,
  weights: { success_rate: number; latency: number; throughput: number }
): number {
  const total = weights.success_rate + weights.latency + weights.throughput
  if (total <= 0) return 0
  const sr = clamp01(normalizeRate(row.success_rate))
  const lat =
    row.avg_latency_ms > 0 ? Math.min(1, 3000 / row.avg_latency_ms) : 0
  const tps = row.avg_tps > 0 ? Math.min(1, row.avg_tps / 200) : 0
  const score =
    (sr * weights.success_rate +
      lat * weights.latency +
      tps * weights.throughput) /
    total
  return Math.round(score * 100)
}

/**
 * 按排行榜规则排序：综合榜用配置权重算分，其余按指标 + 配置方向排序。
 */
export function sortRows(
  rows: MonitorRankRow[],
  metric: MonitorMetricKey,
  rule: MonitorRankConfig
): MonitorRankRow[] {
  const sorted = rows.map((row) =>
    metric === 'overall'
      ? { ...row, overall_score: overallScoreWithWeights(row, rule.weights) }
      : row
  )
  const dir = rule.sortDir === 'asc' ? 1 : -1
  const valueOf = (row: MonitorRankRow): number => {
    switch (metric) {
      case 'success_rate':
        return Number.isFinite(row.success_rate)
          ? row.success_rate
          : Number.NEGATIVE_INFINITY
      case 'latency':
        return row.avg_latency_ms > 0
          ? row.avg_latency_ms
          : Number.POSITIVE_INFINITY
      case 'throughput':
        return row.avg_tps
      default:
        return row.overall_score
    }
  }
  sorted.sort((a, b) => {
    const va = valueOf(a)
    const vb = valueOf(b)
    if (va === vb) return a.model_name.localeCompare(b.model_name)
    return va < vb ? -dir : dir
  })
  return sorted.map((row, idx) => ({ ...row, rank: idx + 1 }))
}

/**
 * 模型监控「测活」（spec 096）：
 * 通过平台自己域名发一个真实请求，验证整条中转链。
 * 仅 root 可用。返回首字延迟、状态、吞吐。
 */
export type ModelPingResult = {
  success: boolean
  message?: string
  status?: 'ok' | 'error'
  ttft_ms?: number
  total_ms?: number
  throughput?: number
  /** 本次测活放行时间（Unix 秒），用于计算全站倒计时 */
  last_at?: number
  /** 窗口内的测活时间戳 */
  pings?: number[]
  /** 窗口内最多测活次数 */
  limit?: number
  /** 限流窗口（秒） */
  window?: number
}

/** 某模型最近一次测活状态（来自 /api/model-monitor/ping/state） */
export type ModelPingState = {
  last_at: number
  pings?: number[]
  limit?: number
  window?: number
  success: boolean
  status?: 'ok' | 'error'
  message?: string
  ttft_ms?: number
  total_ms?: number
  throughput?: number
  by_user_id?: number
  by_username?: string
}

export async function pingModel(model: string): Promise<ModelPingResult> {
  const res = await api.post<ModelPingResult>('/api/model-monitor/ping', {
    model,
  })
  return res.data
}

/** 全站测活状态：模型名 → 上次测活时间/间隔/结果 */
export async function getPingStates(): Promise<Record<string, ModelPingState>> {
  const res = await api.get<{
    success: boolean
    data?: Record<string, ModelPingState>
  }>('/api/model-monitor/ping/state')
  return res.data?.data ?? {}
}
