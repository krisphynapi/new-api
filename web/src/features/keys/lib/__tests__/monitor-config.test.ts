import { describe, expect, test } from 'vitest'

import {
  DEFAULT_TOKEN_MONITOR_CONFIG,
  type TokenMonitorConfig,
} from '../../types'
import { readTokenMonitorConfig, toTokenMonitorPayload } from '../api-key-form'

const legacyMasterOff: TokenMonitorConfig = {
  ...DEFAULT_TOKEN_MONITOR_CONFIG,
  enabled: false,
  billing_enabled: true,
  cache_enabled: true,
}

describe('API key monitor config compatibility', () => {
  test('new keys default both monitoring rules to off', () => {
    expect(DEFAULT_TOKEN_MONITOR_CONFIG.enabled).toBe(false)
    expect(DEFAULT_TOKEN_MONITOR_CONFIG.billing_enabled).toBe(false)
    expect(DEFAULT_TOKEN_MONITOR_CONFIG.cache_enabled).toBe(false)
  })

  test('legacy master-off configs stay off even if old sub-rule flags are true', () => {
    const effective = readTokenMonitorConfig(legacyMasterOff)
    expect(effective.enabled).toBe(false)
    expect(effective.billing_enabled).toBe(false)
    expect(effective.cache_enabled).toBe(false)
  })

  test('saved keys without a consecutive count continue using their rolling window', () => {
    expect(
      readTokenMonitorConfig({ enabled: true, cache_enabled: true })
    ).toMatchObject({
      cache_enabled: true,
      cache_consecutive_low: 0,
    })
  })

  test('payload derives the backend master gate from independent rule switches', () => {
    expect(
      toTokenMonitorPayload({
        ...legacyMasterOff,
        enabled: false,
        billing_enabled: true,
        cache_enabled: false,
      })
    ).toMatchObject({
      enabled: true,
      billing_enabled: true,
      cache_enabled: false,
    })
    expect(
      toTokenMonitorPayload({
        ...legacyMasterOff,
        enabled: true,
        billing_enabled: false,
        cache_enabled: false,
      })
    ).toMatchObject({
      enabled: false,
      billing_enabled: false,
      cache_enabled: false,
    })
  })
})
