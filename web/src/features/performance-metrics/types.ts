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
export type PerformanceSummary = {
  avg_latency_ms: number
  success_rate: number
  avg_tps: number
}

export type PerformanceSeriesPoint = {
  ts: number
  avg_ttft_ms: number
  avg_latency_ms: number
  success_rate: number
  avg_tps: number
}

export type PerformanceGroup = {
  group: string
  avg_ttft_ms: number
  avg_latency_ms: number
  success_rate: number
  avg_tps: number
  series: PerformanceSeriesPoint[]
}

export type PerformanceMetricsData = {
  success: boolean
  message?: string
  data: {
    summary?: PerformanceSummary | null
    series?: PerformanceSeriesPoint[]
    window_start?: number
    window_end?: number
    model_name: string
    series_schema?: string
    groups: PerformanceGroup[]
  }
}

export type SuccessRatePoint = {
  ts: number
  success_rate: number
  /** Unique recent-sample id used for incremental merge / dedupe. */
  id?: number
  /** Recent-sample probes only: request count represented by this bar. */
  request_count?: number
  /** Recent-sample probes only: successful requests represented by this bar. */
  success_count?: number
  /** Recent-sample probes only: average latency represented by this bar. */
  avg_latency_ms?: number
}

/** spec 181：分组口径的模型切片（只统计该分组内的调用）。 */
export type PerfGroupModelSummary = {
  model_name: string
  request_count: number
  success_rate: number
  avg_latency_ms: number
  avg_ttft_ms: number
  avg_tps: number
  recent_success_series?: SuccessRatePoint[]
}

/** spec 181：分组口径汇总。分组卡片不再复用模型级合计。 */
export type PerfGroupSummary = {
  group: string
  model_count: number
  request_count: number
  success_rate: number
  avg_latency_ms: number
  avg_ttft_ms: number
  avg_tps: number
  spark?: SuccessRatePoint[]
  models: PerfGroupModelSummary[]
}

export type PerfModelSummary = {
  model_name: string
  avg_ttft_ms?: number
  avg_latency_ms: number
  success_rate: number
  avg_tps: number
  recent_success_series?: SuccessRatePoint[]
  request_count?: number
  no_traffic?: boolean
}

export type PerfSummaryAllData = {
  success: boolean
  message?: string
  data: {
    summary?: PerformanceSummary | null
    window_start?: number
    window_end?: number
    /** 按最近 N 条请求统计时：每个分组取样的请求条数。 */
    sample_limit?: number
    /** 按最近 N 条请求统计时：每个分组输出的探针根数。 */
    probe_count?: number
    /** 本次已加载样本中的最大样本 ID，供增量轮询接续。 */
    recent_cursor?: number
    models: PerfModelSummary[]
    recent_success_series?: Record<string, SuccessRatePoint[]>
    /** spec 181：后端按 (分组, 模型) 归纳的分组口径数据。 */
    groups?: PerfGroupSummary[]
  }
}

/** Incremental recent-sample update response. */
export type PerfRecentUpdatesData = {
  success: boolean
  message?: string
  data: {
    cursor: number
    groups?: Record<string, SuccessRatePoint[]>
  }
}
