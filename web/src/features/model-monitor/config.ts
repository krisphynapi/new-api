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
// 模型监控全局配置：探针颜色阈值、数字颜色、各排行榜规则、测活开关与频率。
// 配置持久化到系统 option（model_monitor_config），页面全局生效。
// ----------------------------------------------------------------------------
import { api } from '@/lib/api'

import type { MonitorMetricKey } from './types'

export const CONFIG_KEY = 'model_monitor_config'

/** 颜色档位。gray 表示「无流量/数据不足」，不是失败，不能按红色告警处理。 */
export type MonitorToneKey = 'green' | 'yellow' | 'red' | 'gray'

/** 基础条件：满足全部条件的模型才能上榜 */
export type MonitorRule = {
  id: string
  metric: 'success_rate' | 'throughput' | 'latency'
  op: 'gte' | 'lte'
  value: number
  enabled: boolean
}

/** 单个排行榜的规则配置 */
export type MonitorRankConfig = {
  target: MonitorMetricKey
  /** 基础条件：全部满足才能上榜 */
  conditions: MonitorRule[]
  /** 单指标榜的排序方向 */
  sortDir: 'asc' | 'desc'
  /** 综合榜评分权重（成功率越高越好、延迟越低越好、吞吐越高越好） */
  weights: { success_rate: number; latency: number; throughput: number }
}

export type MonitorPingLimit = { count: number; window: number }
export type MonitorModelType = 'chat' | 'image' | 'audio' | 'video' | 'other'

export type MonitorConfig = {
  /** 成功率颜色阈值：>=green 绿, >=yellow 黄, <yellow 红 */
  thresholds: { green: number; yellow: number }
  /** 各档颜色（Tailwind 语义色名，映射到探针圆点/文字/曲线） */
  tones: Record<MonitorToneKey, string>
  /** 各排行榜的规则（基础条件、排序方向、综合权重） */
  rankConfigs: Record<MonitorMetricKey, MonitorRankConfig>
  /** 探针外观：总高(px) / 每根宽(px) / 数量(根) */
  probe: { height: number; width: number; count: number }
  /** 分组级探针外观（spec 182）：与模型探针分开配置 */
  groupProbe?: { height: number; width: number; count: number }
  /** 测活请求体：随机内容/长度/是否工具调用/流式 */
  pingRequest: {
    stream: boolean
    randomLength: number
    toolCall: boolean
  }
  /** 是否开启测活（关闭后前端隐藏按钮，后端直接拒绝） */
  pingEnabled: boolean
  /** 默认测活频率（兜底）：window 秒内最多 count 次 */
  pingLimit: MonitorPingLimit
  /** 按类型默认频率（优先于 pingLimit，按模型覆盖优先于本项） */
  pingTypeLimits: Record<MonitorModelType, MonitorPingLimit>
  /** 按模型覆盖的测活频率 */
  pingLimits: Record<string, MonitorPingLimit>
}

const DEFAULT_TONES: Record<MonitorToneKey, string> = {
  green: 'emerald',
  yellow: 'amber',
  red: 'red',
  // 无流量模型：中性灰，避免被误读成「挂了」
  gray: 'slate',
}

export const DEFAULT_RANK_CONFIGS: Record<
  MonitorMetricKey,
  MonitorRankConfig
> = {
  overall: {
    target: 'overall',
    conditions: [],
    sortDir: 'desc',
    weights: { success_rate: 50, latency: 30, throughput: 20 },
  },
  success_rate: {
    target: 'success_rate',
    conditions: [],
    sortDir: 'desc',
    weights: { success_rate: 50, latency: 30, throughput: 20 },
  },
  latency: {
    target: 'latency',
    conditions: [],
    sortDir: 'asc',
    weights: { success_rate: 50, latency: 30, throughput: 20 },
  },
  throughput: {
    target: 'throughput',
    conditions: [],
    sortDir: 'desc',
    weights: { success_rate: 50, latency: 30, throughput: 20 },
  },
}

export const DEFAULT_TYPE_LIMITS: Record<MonitorModelType, MonitorPingLimit> = {
  chat: { count: 1, window: 60 },
  image: { count: 1, window: 300 },
  audio: { count: 1, window: 300 },
  // 视频生成最慢，限流与图像同级
  video: { count: 1, window: 300 },
  other: { count: 1, window: 120 },
}

export const DEFAULT_CONFIG: MonitorConfig = {
  thresholds: { green: 90, yellow: 70 },
  tones: DEFAULT_TONES,
  rankConfigs: DEFAULT_RANK_CONFIGS,
  // spec 184：探针默认更矮（28px），后台可调
  probe: { height: 28, width: 5, count: 12 },
  // 分组可用率条：与原型一致的 120 根细柱（3px 宽、42px 高），后台可调
  groupProbe: { height: 42, width: 3, count: 120 },
  pingRequest: { stream: true, randomLength: 20, toolCall: false },
  pingEnabled: true,
  pingLimit: { count: 1, window: 60 },
  pingTypeLimits: DEFAULT_TYPE_LIMITS,
  pingLimits: {},
}

let cachedConfig: MonitorConfig | null = null

/** 已加载过的配置（用于页面即时渲染，避免再次出现「加载中」）。 */
export function getCachedMonitorConfig(): MonitorConfig | null {
  return cachedConfig
}

/** 读取模型监控配置（失败/缺失时回退默认值，全局共享）。 */
/**
 * 读取模型状态页的分组显示配置（spec 190）。
 *
 * 与后端过滤同源：`group_ratio_setting.monitor_excluded_groups`
 * （spec 180 建立，`/api/pricing` 公开下发，summary 接口按它过滤）。
 * 返回 `groups`（站点全部分组）与 `excluded`（当前不展示的分组）。
 */
export async function fetchMonitorGroupVisibility(): Promise<{
  groups: string[]
  excluded: string[]
}> {
  try {
    const res = await api.get<{
      group_ratio?: Record<string, number>
      monitor_excluded_groups?: string[]
    }>('/api/pricing')
    const map = res.data?.group_ratio
    const groups =
      map && typeof map === 'object' ? Object.keys(map).sort() : []
    const raw = res.data?.monitor_excluded_groups
    const excluded = Array.isArray(raw)
      ? raw.map((g) => String(g).trim()).filter(Boolean)
      : []
    return { groups, excluded }
  } catch {
    return { groups: [], excluded: [] }
  }
}

/** 保存「模型状态页展示哪些分组」：写入不展示的分组列表。 */
export async function saveMonitorGroupVisibility(
  excluded: string[]
): Promise<boolean> {
  try {
    await api.put<{ success: boolean }>('/api/option/', {
      key: 'group_ratio_setting.monitor_excluded_groups',
      value: JSON.stringify(excluded),
    })
    return true
  } catch {
    return false
  }
}

export async function fetchMonitorConfig(): Promise<MonitorConfig> {
  try {
    const res = await api.get<{ success: boolean; data?: string }>(
      '/api/model-monitor/config'
    )
    const raw = res.data?.data
    if (typeof raw === 'string' && raw.length > 0) {
      cachedConfig = normalizeConfig(JSON.parse(raw))
      return cachedConfig
    }
  } catch {
    /* 兼容旧后端：回退到完整 option 列表 */
  }
  try {
    const res = await api.get<{
      success: boolean
      data?: Array<{ key?: string; value?: string }>
    }>('/api/option/')
    const list = res.data?.data
    if (Array.isArray(list)) {
      const hit = list.find((o) => o && o.key === CONFIG_KEY)
      const raw = hit?.value
      if (typeof raw === 'string' && raw.length > 0) {
        cachedConfig = normalizeConfig(JSON.parse(raw))
        return cachedConfig
      }
    }
  } catch {
    /* 忽略，回退默认 */
  }
  return cachedConfig ?? DEFAULT_CONFIG
}

/** 保存配置（管理员） */
export async function saveMonitorConfig(
  config: MonitorConfig
): Promise<boolean> {
  try {
    await api.put<{ success: boolean }>('/api/option/', {
      key: CONFIG_KEY,
      value: JSON.stringify(config),
    })
    cachedConfig = config
    return true
  } catch {
    return false
  }
}

/** 合并/规范化外部配置，确保字段完整（兼容旧的 rules / rankRules） */
function normalizeConfig(raw: unknown): MonitorConfig {
  if (!raw || typeof raw !== 'object') return DEFAULT_CONFIG
  const r = raw as Partial<MonitorConfig> & {
    rules?: MonitorRule[]
    rankRules?: Array<{ target: MonitorMetricKey; conditions: MonitorRule[] }>
    pingInterval?: number
    pingLimits?: unknown
  }
  const legacyRules = Array.isArray(r.rules) ? r.rules : []
  return {
    thresholds: {
      green: finiteNumber(r.thresholds?.green, DEFAULT_CONFIG.thresholds.green),
      yellow: finiteNumber(
        r.thresholds?.yellow,
        DEFAULT_CONFIG.thresholds.yellow
      ),
    },
    tones: {
      green: safeTone(r.tones?.green),
      yellow: safeTone(r.tones?.yellow),
      red: safeTone(r.tones?.red),
      // 老配置里没有 gray 档位，回退到中性灰
      gray: safeTone(r.tones?.gray, 'slate'),
    },
    rankConfigs: normalizeRankConfigs(
      r.rankConfigs,
      r.rankRules,
      legacyRules
    ),
    probe: {
      height: finiteNumber(r.probe?.height, DEFAULT_CONFIG.probe.height),
      width: finiteNumber(r.probe?.width, DEFAULT_CONFIG.probe.width),
      count: finiteNumber(r.probe?.count, DEFAULT_CONFIG.probe.count),
    },
    groupProbe: {
      height: finiteNumber(
        r.groupProbe?.height,
        DEFAULT_CONFIG.groupProbe?.height ?? DEFAULT_CONFIG.probe.height
      ),
      width: finiteNumber(
        r.groupProbe?.width,
        DEFAULT_CONFIG.groupProbe?.width ?? DEFAULT_CONFIG.probe.width
      ),
      count: finiteNumber(
        r.groupProbe?.count,
        DEFAULT_CONFIG.groupProbe?.count ?? DEFAULT_CONFIG.probe.count
      ),
    },
    pingRequest: {
      stream: r.pingRequest?.stream !== false,
      randomLength: finiteNumber(
        r.pingRequest?.randomLength,
        DEFAULT_CONFIG.pingRequest.randomLength
      ),
      toolCall: r.pingRequest?.toolCall === true,
    },
    pingEnabled: r.pingEnabled !== false,
    pingLimit: normalizeLimit(
      r.pingLimit,
      finiteNumber(r.pingInterval, DEFAULT_CONFIG.pingLimit.window)
    ),
    pingTypeLimits: normalizeTypeLimits(r.pingTypeLimits),
    pingLimits: normalizePingLimits(r.pingLimits),
  }
}

function normalizeRankConfigs(
  raw: unknown,
  legacyRankRules: unknown,
  legacyRules: MonitorRule[]
): Record<MonitorMetricKey, MonitorRankConfig> {
  const source =
    raw && typeof raw === 'object'
      ? (raw as Partial<Record<MonitorMetricKey, MonitorRankConfig>>)
      : {}
  const legacy = Array.isArray(legacyRankRules)
    ? (legacyRankRules as Array<{
        target: MonitorMetricKey
        conditions: MonitorRule[]
      }>)
    : []
  const out = {} as Record<MonitorMetricKey, MonitorRankConfig>
  for (const key of [
    'overall',
    'success_rate',
    'latency',
    'throughput',
  ] as MonitorMetricKey[]) {
    const base = DEFAULT_RANK_CONFIGS[key]
    const item = source[key]
    const legacyItem = legacy.find((x) => x.target === key)
    const conditions =
      item?.conditions ?? legacyItem?.conditions ?? legacyRules
    out[key] = {
      target: key,
      conditions: normalizeRules(conditions),
      sortDir:
        item?.sortDir === 'asc' || item?.sortDir === 'desc'
          ? item.sortDir
          : base.sortDir,
      weights: normalizeWeights(item?.weights, base.weights),
    }
  }
  return out
}

function normalizeRules(raw: unknown): MonitorRule[] {
  if (!Array.isArray(raw)) return []
  return raw.filter((rule): rule is MonitorRule => {
    if (!rule || typeof rule !== 'object') return false
    const r = rule as MonitorRule
    return (
      (r.metric === 'success_rate' ||
        r.metric === 'throughput' ||
        r.metric === 'latency') &&
      (r.op === 'gte' || r.op === 'lte') &&
      typeof r.value === 'number' &&
      Number.isFinite(r.value)
    )
  })
}

function normalizeWeights(
  raw: unknown,
  fallback: MonitorRankConfig['weights']
): MonitorRankConfig['weights'] {
  if (!raw || typeof raw !== 'object') return { ...fallback }
  const r = raw as Partial<MonitorRankConfig['weights']>
  const pick = (v: unknown, def: number) => {
    const n = finiteNumber(v, def)
    return n >= 0 ? n : def
  }
  return {
    success_rate: pick(r.success_rate, fallback.success_rate),
    latency: pick(r.latency, fallback.latency),
    throughput: pick(r.throughput, fallback.throughput),
  }
}

function normalizeLimit(raw: unknown, fallbackWindow: number): MonitorPingLimit {
  const fallback = fallbackWindow > 0 ? Math.floor(fallbackWindow) : 60
  if (raw && typeof raw === 'object') {
    const o = raw as { count?: unknown; window?: unknown }
    const count = Math.floor(finiteNumber(o.count, 1))
    const window = Math.floor(finiteNumber(o.window, fallback))
    return {
      count: count > 0 ? count : 1,
      window: window > 0 ? window : fallback,
    }
  }
  return { count: 1, window: fallback }
}

function normalizeTypeLimits(
  raw: unknown
): Record<MonitorModelType, MonitorPingLimit> {
  const out = { ...DEFAULT_TYPE_LIMITS }
  if (!raw || typeof raw !== 'object') return out
  const r = raw as Partial<Record<MonitorModelType, unknown>>
  for (const key of ['chat', 'image', 'audio', 'video', 'other'] as MonitorModelType[]) {
    if (r[key]) out[key] = normalizeLimit(r[key], out[key].window)
  }
  return out
}

function normalizePingLimits(
  raw: unknown
): Record<string, MonitorPingLimit> {
  if (!raw || typeof raw !== 'object') return {}
  const out: Record<string, MonitorPingLimit> = {}
  for (const [name, value] of Object.entries(raw as Record<string, unknown>)) {
    if (typeof value === 'number' && Number.isFinite(value) && value > 0) {
      out[name] = { count: 1, window: Math.floor(value) }
      continue
    }
    if (value && typeof value === 'object') {
      out[name] = normalizeLimit(value, 60)
    }
  }
  return out
}

/** 读取可配置测活间隔的模型列表（当前有启用渠道的模型） */
export async function fetchMonitorModels(): Promise<string[]> {
  try {
    const res = await api.get<{ success: boolean; data?: string[] }>(
      '/api/model-monitor/models'
    )
    return Array.isArray(res.data?.data) ? res.data.data : []
  } catch {
    return []
  }
}

function finiteNumber(v: unknown, fallback: number): number {
  return typeof v === 'number' && Number.isFinite(v) ? v : fallback
}

function safeTone(v: unknown, fallback = 'emerald'): string {
  return typeof v === 'string' && v.length > 0 ? v : fallback
}

/** 根据成功率 + 阈值算出颜色档位 */
/**
 * 阈值按「百分数」配置（后台输入框填 90 表示 90%），
 * 而各处的成功率既有 0-1（后端 ModelSummary）也有 0-100（探针柱高）两种量纲。
 * 这里统一归一到 0-1 再比较，避免 92% 的模型因量纲错位被判成红色。
 */
function normalizeRate(rate: number): number {
  if (!Number.isFinite(rate)) return Number.NaN
  // 大于 1 说明是百分数写法。
  return rate > 1 ? rate / 100 : rate
}

function normalizeThreshold(threshold: number): number {
  if (!Number.isFinite(threshold)) return Number.NaN
  return threshold > 1 ? threshold / 100 : threshold
}

export function toneOf(rate: number, cfg: MonitorConfig): MonitorToneKey {
  const value = normalizeRate(rate)
  // 无流量 / 数据不足：中性灰。这里以前返回 red，导致「没人用」的模型
  // 全部显示成红色故障态，用户反馈过（没人用不等于失败）。
  if (!Number.isFinite(value)) return 'gray'
  if (value >= normalizeThreshold(cfg.thresholds.green)) return 'green'
  if (value >= normalizeThreshold(cfg.thresholds.yellow)) return 'yellow'
  return 'red'
}

/** 应用某个排行榜的基础条件：返回满足全部条件的模型 */
export function applyRankConditions<
  T extends { success_rate: number; avg_tps: number; avg_latency_ms: number },
>(rows: T[], rule: MonitorRankConfig): T[] {
  const conditions = rule.conditions.filter((c) => c.enabled)
  if (conditions.length === 0) return rows
  return rows.filter((row) =>
    conditions.every((condition) => {
      let v: number
      if (condition.metric === 'success_rate') v = row.success_rate
      else if (condition.metric === 'throughput') v = row.avg_tps
      else v = row.avg_latency_ms
      if (!Number.isFinite(v)) return false
      return condition.op === 'gte' ? v >= condition.value : v <= condition.value
    })
  )
}
