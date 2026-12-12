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
import { describe, expect, test } from 'vitest'

import { formValuesToPlanPayload, planToFormValues } from '../lib/plan-form'
import {
  parsePurchaseEligibilityRules,
  serializePurchaseEligibilityRules,
  type SubscriptionPlan,
} from '../types'

describe('purchase eligibility rules', () => {
  test('round-trips rules through the plan JSON', () => {
    const raw = serializePurchaseEligibilityRules([
      { type: 'group_quota', group: 'vip', min: 10 },
      { type: 'registered_days', min: 7 },
      { type: 'paid_orders', min: 2 },
    ])
    expect(parsePurchaseEligibilityRules(raw)).toEqual([
      { type: 'group_quota', group: 'vip', min: 10 },
      { type: 'registered_days', group: '', min: 7 },
      { type: 'paid_orders', group: '', min: 2 },
    ])
  })

  test('empty or invalid input means no rules', () => {
    expect(serializePurchaseEligibilityRules([])).toBe('')
    expect(parsePurchaseEligibilityRules('')).toEqual([])
    expect(parsePurchaseEligibilityRules('not json')).toEqual([])
    expect(parsePurchaseEligibilityRules('{"rules":"x"}')).toEqual([])
  })

  test('round-trips extended rules (window / model / range / not)', () => {
    const raw = serializePurchaseEligibilityRules(
      [
        {
          type: 'group_tokens',
          group: 'vip',
          window_hours: 24,
          min: 1000,
        },
        {
          type: 'model_tokens',
          model: 'cn:glm-5.3',
          min: 100,
          max: 5000,
          not: true,
        },
        { type: 'total_quota', window_hours: 168, min: 5 },
        { type: 'quota_balance', min: 1 },
      ],
      'any'
    )
    expect(JSON.parse(raw).match).toBe('any')
    expect(parsePurchaseEligibilityRules(raw)).toEqual([
      {
        type: 'group_tokens',
        group: 'vip',
        min: 1000,
        window_hours: 24,
      },
      {
        type: 'model_tokens',
        group: '',
        min: 100,
        model: 'cn:glm-5.3',
        max: 5000,
        not: true,
      },
      {
        type: 'total_quota',
        group: '',
        min: 5,
        window_hours: 168,
      },
      { type: 'quota_balance', group: '', min: 1 },
    ])
  })

  test('editing a legacy window displays recent hours and keeps the same time limit', () => {
    const plan = {
      purchase_eligibility:
        '{"rules":[{"type":"total_quota","min":5,"window_hours":168}]}',
    } as SubscriptionPlan
    const values = planToFormValues(plan)
    expect(values.purchase_eligibility_rules?.[0]).toMatchObject({
      range: 'recent',
      window_unit: 'hour',
      window_hours: 168,
    })
    expect(
      JSON.parse(
        formValuesToPlanPayload(values).plan.purchase_eligibility ?? ''
      )
    ).toEqual({
      rules: [
        {
          type: 'total_quota',
          min: 5,
          range: 'recent',
          window_unit: 'hour',
          window_hours: 168,
        },
      ],
    })
  })

  test('legacy config without match parses as all', () => {
    expect(
      parsePurchaseEligibilityRules(
        '{"rules":[{"type":"registered_days","min":7}]}'
      )
    ).toEqual([{ type: 'registered_days', group: '', min: 7 }])
    expect(
      JSON.parse(
        serializePurchaseEligibilityRules([{ type: 'registered_days', min: 7 }])
      )
    ).toEqual({ rules: [{ type: 'registered_days', min: 7 }] })
  })
})
