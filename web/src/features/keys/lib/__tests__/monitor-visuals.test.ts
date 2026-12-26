import { describe, expect, test } from 'vitest'

import {
  cacheProbeHeight,
  cacheProbeTone,
  fillCacheProbeSlots,
  monitorTriggeredMessageKey,
  splitGuardDuration,
} from '../monitor-visuals'

describe('cache monitor probe visuals', () => {
  test('uses 85% and 75% inclusive boundaries for green/yellow/red', () => {
    expect(cacheProbeTone(100)).toBe('green')
    expect(cacheProbeTone(85)).toBe('green')
    expect(cacheProbeTone(84.9)).toBe('yellow')
    expect(cacheProbeTone(75)).toBe('yellow')
    expect(cacheProbeTone(74.9)).toBe('red')
    expect(cacheProbeTone(0)).toBe('red')
  })

  test('bar height grows with cache hit rate and keeps a visible minimum', () => {
    expect(cacheProbeHeight(100, 28)).toBe(28)
    expect(cacheProbeHeight(50, 28)).toBe(14)
    expect(cacheProbeHeight(0, 28)).toBe(7)
    expect(cacheProbeHeight(90, 28)).toBeGreaterThan(cacheProbeHeight(80, 28))
  })

  test('keeps only the newest 12 samples and left-pads missing slots', () => {
    const samples = Array.from({ length: 14 }, (_, rate) => ({ rate }))
    const slots = fillCacheProbeSlots(samples, 12)
    expect(slots).toHaveLength(12)
    expect(slots[0]).toEqual({ rate: 2 })
    expect(slots[11]).toEqual({ rate: 13 })

    expect(fillCacheProbeSlots([{ rate: 80 }], 3)).toEqual([
      null,
      null,
      { rate: 80 },
    ])
  })

  test('formats guardian elapsed time parts', () => {
    expect(splitGuardDuration(59)).toEqual({ days: 0, hours: 0, minutes: 0 })
    expect(splitGuardDuration(3 * 86400 + 2 * 3600 + 5 * 60)).toEqual({
      days: 3,
      hours: 2,
      minutes: 5,
    })
  })

  test('maps only known triggered rules to a reason message', () => {
    expect(monitorTriggeredMessageKey('both')).toContain('both monitoring')
    expect(monitorTriggeredMessageKey('usage_charge')).toContain(
      'usage billing'
    )
    expect(monitorTriggeredMessageKey('cache_hit_rate')).toContain(
      'cache hit-rate'
    )
    expect(monitorTriggeredMessageKey('')).toBeNull()
    expect(monitorTriggeredMessageKey('future_rule')).toBeNull()
  })
})
