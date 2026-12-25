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
// ----------------------------------------------------------------------------
// Model Monitor types
// ----------------------------------------------------------------------------

/** Below this many requests a rate is not statistically meaningful. */
export const PROBE_MIN_SAMPLES = 5

/** 模型监控排行指标：综合 / 成功率 / 延迟 / 吞吐 */
export type MonitorMetricKey =
  | 'overall'
  | 'success_rate'
  | 'latency'
  | 'throughput'

export type MonitorTimeWindow = 24 | 168

/** 单模型探针摘要（来自 /api/perf-metrics/summary） */
export type MonitorModelSummary = {
  model_name: string
  /** spec 178：该模型在窗口内真实产生过请求的分组。 */
  groups?: string[]
  type?: 'chat' | 'image' | 'audio' | 'video' | 'other'
  avg_latency_ms: number
  success_rate: number
  avg_tps: number
  request_count?: number
  /** 窗口内没有请求，但分组仍有启用渠道在服务。 */
  no_traffic?: boolean
  /** 近期成功率时序，用于探针 sparkline */
  recent_success_series?: Array<{ ts: number; success_rate: number }>
}

/** 排行榜单行：由 summary 聚合 + 排行计算得出 */
export type MonitorRankRow = {
  cacheHitRate?: number | null
  rank: number
  model_name: string
  /** spec 178：该模型真实所属分组（来自 perf_metrics 实际调用）。 */
  groups: string[]
  /** spec 181：从分组视图构造的成员行会带上所属分组，展开曲线按组取数。 */
  group?: string
  type: 'chat' | 'image' | 'audio' | 'video' | 'other'
  avg_ttft_ms: number
  avg_latency_ms: number
  success_rate: number
  avg_tps: number
  request_count: number
  /** 综合得分 0-100 */
  overall_score: number
  /** 探针状态：ok / degraded / down / unknown */
  probe: ProbeStatus
  /** 状态颜色分级 */
  level: 'excellent' | 'good' | 'warning' | 'critical' | 'unknown'
  spark?: Array<{ ts: number; success_rate: number }>
}

/** 后端 group_models：某个 (分组, 模型) 在窗口内的真实统计（spec 181）。 */
export type MonitorGroupModel = {
  model_name: string
  request_count: number
  success_rate: number
  avg_latency_ms: number
  avg_ttft_ms: number
  avg_tps: number
  recent_success_series?: Array<{ ts: number; success_rate: number }>
}

export type MonitorSparkPoint = {
  ts: number
  success_rate: number
  id?: number
  request_count?: number
  success_count?: number
  avg_latency_ms?: number
}

/** 后端 groups：分组口径汇总，只含该分组真实发生的调用。 */
export type MonitorGroupSummary = {
  group: string
  model_count: number
  request_count: number
  success_rate: number
  avg_latency_ms: number
  avg_ttft_ms: number
  avg_tps: number
  spark?: MonitorSparkPoint[]
  models: MonitorGroupModel[]
}

export type MonitorRecentUpdates = {
  cursor: number
  groups?: Record<string, MonitorSparkPoint[]>
}

export type ProbeStatus = 'ok' | 'degraded' | 'down' | 'unknown'

export type MonitorSummary = {
  total_models: number
  total_requests: number
  avg_success_rate: number
  avg_latency_ms: number
  avg_tps: number
  ok_count: number
  degraded_count: number
  down_count: number
  unknown_count: number
}

export type MonitorData = {
  /** 每个分组统计的最近请求条数。 */
  sample_limit: number
  /** 分组探针根数。 */
  probe_count: number
  /** 本次已加载样本中的最大样本 ID，用于增量轮询。 */
  recent_cursor?: number
  fetched_at: number
  summary: MonitorSummary
  rows: MonitorRankRow[]
  /** spec 181：分组口径汇总，分组卡片唯一数据源。 */
  group_summaries?: MonitorGroupSummary[]
}
