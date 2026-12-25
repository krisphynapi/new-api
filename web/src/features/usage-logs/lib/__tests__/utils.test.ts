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
import { afterEach, describe, expect, test, vi } from 'vitest'

import { buildQueryParams } from '../query-params'
import { buildApiParams, getDefaultTimeRange } from '../utils'

afterEach(() => {
  vi.useRealTimers()
})

describe('getDefaultTimeRange', () => {
  test('defaults to the current local calendar day', () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date(2026, 10, 28, 12, 34, 56, 789))

    const { start, end } = getDefaultTimeRange()

    expect(start.getFullYear()).toBe(2026)
    expect(start.getMonth()).toBe(10)
    expect(start.getDate()).toBe(28)
    expect(start.getHours()).toBe(0)
    expect(start.getMinutes()).toBe(0)
    expect(start.getSeconds()).toBe(0)
    expect(start.getMilliseconds()).toBe(0)
    expect(end.getFullYear()).toBe(2026)
    expect(end.getMonth()).toBe(10)
    expect(end.getDate()).toBe(28)
    expect(end.getHours()).toBe(23)
    expect(end.getMinutes()).toBe(59)
    expect(end.getSeconds()).toBe(59)
    expect(end.getMilliseconds()).toBe(999)
  })
})

describe('usage log exclusions', () => {
  test('serializes repeated exclusions and normalizes merged error types', () => {
    const params = buildApiParams({
      page: 2,
      pageSize: 50,
      isAdmin: false,
      searchParams: {
        excludeGroups: ['premium', 'legacy,group', 'premium', ''],
        excludeTypes: ['5', '8', '2', '0', '99', 'invalid'],
      },
    })

    expect(params).toMatchObject({
      exclude_group: ['premium', 'legacy,group', 'premium'],
      exclude_type: [5, 8, 2],
    })
    const query = buildQueryParams(params as unknown as Record<string, unknown>)
    expect(query.getAll('exclude_group')).toEqual([
      'premium',
      'legacy,group',
      'premium',
    ])
    expect(query.getAll('exclude_type')).toEqual(['5', '8', '2'])
  })

  test('omits empty exclusions so legacy URLs retain their request shape', () => {
    const params = buildApiParams({
      page: 1,
      pageSize: 20,
      isAdmin: true,
      searchParams: { excludeGroups: [], excludeTypes: [] },
    })
    expect(params).not.toHaveProperty('exclude_group')
    expect(params).not.toHaveProperty('exclude_type')
  })

  test('only sends include_retries when the retry toggle is enabled', () => {
    const hidden = buildApiParams({
      page: 1,
      pageSize: 20,
      isAdmin: true,
      searchParams: {},
    })
    expect(hidden).not.toHaveProperty('include_retries')

    const shown = buildApiParams({
      page: 1,
      pageSize: 20,
      isAdmin: true,
      searchParams: { includeRetries: true },
    })
    expect(shown.include_retries).toBe(true)
  })
})
