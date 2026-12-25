import type { MonitorData, MonitorSparkPoint } from './types'

export type RecentUpdatesInput = {
  cursor: number
  groups?: Record<string, MonitorSparkPoint[]>
}

export type MergeRecentUpdatesResult = {
  data: MonitorData
  unknownGroups: string[]
}

function clampPct(value: number): number {
  if (!Number.isFinite(value)) return 0
  return Math.max(0, Math.min(100, value))
}

function round2(value: number): number {
  return Math.round(value * 100) / 100
}

/**
 * 把增量拉到的“新探针”追加到各分组 spark 右侧，并丢弃最旧的点，
 * 使探针条保持最近 sample_limit 条；同时刷新分组与顶部汇总的成功率/延迟。
 * 没有变化的字段（例如吞吐 avg_tps）留待全量刷新。
 */
export function mergeRecentUpdates(
  data: MonitorData,
  updates: RecentUpdatesInput
): MergeRecentUpdatesResult {
  const incoming = updates.groups ?? {}
  const existingGroups = data.group_summaries ?? []
  const knownGroups = new Set(existingGroups.map((group) => group.group))
  const unknownGroups = Object.keys(incoming).filter(
    (group) => !knownGroups.has(group)
  )
  const limit = Math.max(1, data.sample_limit || 1)
  let changed = false

  const groupSummaries = existingGroups.map((group) => {
    const points = incoming[group.group]
    if (!points || points.length === 0) return group
    const previous = group.spark ?? []
    const seen = new Set(
      previous
        .map((point) => point.id)
        .filter((id): id is number => typeof id === 'number')
    )
    const fresh = points.filter(
      (point) => typeof point.id !== 'number' || !seen.has(point.id)
    )
    if (fresh.length === 0) return group
    changed = true

    const spark = [...previous, ...fresh].slice(-limit)
    let requests = 0
    let successes = 0
    let latencySum = 0
    let latencyRequests = 0
    for (const point of spark) {
      const count = Math.max(1, point.request_count ?? 1)
      const ok =
        point.success_count ??
        Math.round((clampPct(point.success_rate) / 100) * count)
      const latency = point.avg_latency_ms ?? 0
      requests += count
      successes += ok
      if (latency > 0) {
        latencySum += latency * count
        latencyRequests += count
      }
    }

    return {
      ...group,
      spark,
      request_count: requests > 0 ? requests : group.request_count,
      success_rate:
        requests > 0
          ? round2((successes / requests) * 100)
          : group.success_rate,
      avg_latency_ms:
        latencyRequests > 0
          ? Math.round(latencySum / latencyRequests)
          : group.avg_latency_ms,
    }
  })

  if (!changed) {
    return {
      data: {
        ...data,
        recent_cursor: updates.cursor ?? data.recent_cursor,
      },
      unknownGroups,
    }
  }

  let totalRequests = 0
  let totalSuccesses = 0
  let latencySum = 0
  let latencyRequests = 0
  for (const group of groupSummaries) {
    const count = group.request_count ?? 0
    totalRequests += count
    totalSuccesses += ((group.success_rate ?? 0) / 100) * count
    if (group.avg_latency_ms > 0) {
      latencySum += group.avg_latency_ms * count
      latencyRequests += count
    }
  }

  return {
    data: {
      ...data,
      recent_cursor: updates.cursor ?? data.recent_cursor,
      group_summaries: groupSummaries,
      summary: {
        ...data.summary,
        total_requests:
          totalRequests > 0 ? totalRequests : data.summary.total_requests,
        avg_success_rate:
          totalRequests > 0
            ? round2((totalSuccesses / totalRequests) * 100)
            : data.summary.avg_success_rate,
        avg_latency_ms:
          latencyRequests > 0
            ? Math.round(latencySum / latencyRequests)
            : data.summary.avg_latency_ms,
      },
    },
    unknownGroups,
  }
}
