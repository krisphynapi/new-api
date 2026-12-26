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

export const CACHE_PROBE_SLOT_COUNT = 12
export const CACHE_PROBE_MAX_HEIGHT = 28

export type CacheProbeTone = 'green' | 'yellow' | 'red'

/** Stable i18n key for the rule that auto-disabled a key, if any. */
export function monitorTriggeredMessageKey(
  rule?: string | null
): string | null {
  switch (rule) {
    case 'both':
      return 'This API key was disabled automatically because both monitoring rules were triggered.'
    case 'usage_charge':
      return 'This API key was disabled automatically by usage billing monitoring.'
    case 'cache_hit_rate':
      return 'This API key was disabled automatically by cache hit-rate monitoring.'
    default:
      return null
  }
}

/**
 * Cache-hit-rate probe color thresholds requested for the key monitor:
 * >= 85% green, >= 75% and < 85% yellow, < 75% red.
 */
export function cacheProbeTone(rate: number): CacheProbeTone {
  if (rate >= 85) return 'green'
  if (rate >= 75) return 'yellow'
  return 'red'
}

/** Probe height in px: higher cache-hit rate means taller bar. */
export function cacheProbeHeight(
  rate: number,
  maxHeight = CACHE_PROBE_MAX_HEIGHT
): number {
  const safe = Number.isFinite(rate) ? Math.max(0, Math.min(100, rate)) : 0
  const minHeight = Math.max(4, Math.round(maxHeight * 0.25))
  return Math.max(minHeight, Math.round((safe / 100) * maxHeight))
}

/** Keep only the newest samples and left-pad empty slots with null. */
export function fillCacheProbeSlots<T>(
  samples: readonly T[],
  slotCount = CACHE_PROBE_SLOT_COUNT
): Array<T | null> {
  const recent = samples.slice(-slotCount)
  const missing = Math.max(0, slotCount - recent.length)
  return [...Array<null>(missing).fill(null), ...recent]
}

export function splitGuardDuration(totalSeconds: number): {
  days: number
  hours: number
  minutes: number
} {
  const safe = Number.isFinite(totalSeconds)
    ? Math.max(0, Math.floor(totalSeconds))
    : 0
  return {
    days: Math.floor(safe / 86400),
    hours: Math.floor((safe % 86400) / 3600),
    minutes: Math.floor((safe % 3600) / 60),
  }
}
