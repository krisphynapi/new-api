import type { TFunction } from 'i18next'
import { describe, expect, test } from 'vitest'

import {
  createSmartRoutingSchema,
  smartRoutingFormValues,
  smartRoutingOptions,
} from '../smart-routing-form'

const t = ((key: string) => key) as TFunction

const baseOptions: Record<string, string> = {
  'loadbalance_setting.by_group': '{}',
  'loadbalance_setting.smart_top_n': '12',
  'loadbalance_setting.smart_explore_percent': '5',
  'loadbalance_setting.smart_fail_cooldown_seconds': '45',
  'loadbalance_setting.smart_min_samples': '10',
  'loadbalance_setting.smart_load_penalty': '1',
  'loadbalance_setting.smart_latency_half_life_minutes': '10',
  'auto_model_setting.enabled': 'false',
  'auto_model_setting.pool': '[]',
}

describe('automatic group routing form', () => {
  test('loads and saves priority, weight, and zero-weight groups', () => {
    const values = smartRoutingFormValues({
      ...baseOptions,
      'group_routing_setting.by_group':
        '{"primary":{"priority":0,"weight":3},"disabled":{"priority":1,"weight":0}}',
    })

    expect(values.group_routing).toBe('primary=0,3\ndisabled=1,0')
    expect(smartRoutingOptions(values)['group_routing_setting.by_group']).toBe(
      '{"primary":{"priority":0,"weight":3},"disabled":{"priority":1,"weight":0}}'
    )
  })

  test.each([
    ['missing weight', 'primary=0'],
    ['non-integer priority', 'primary=1.5,1'],
    ['negative weight', 'primary=0,-1'],
    ['priority above the server limit', 'primary=1000001,1'],
    ['weight above the server limit', 'primary=0,1000000001'],
    ['duplicate group', 'primary=0,1\nprimary=1,2'],
  ])('rejects %s before saving', (_condition, value) => {
    const result = createSmartRoutingSchema(t).safeParse({
      ...smartRoutingFormValues(baseOptions),
      group_routing: value,
    })

    expect(result.success).toBe(false)
    if (result.success) return
    expect(result.error.issues.some((issue) => issue.path[0] === 'group_routing')).toBe(
      true
    )
  })
})
