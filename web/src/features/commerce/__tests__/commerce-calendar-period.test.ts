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
import { describe, expect, it } from 'vitest'

import { getCalendarPeriodRange } from '../components/commerce-stats-panel'

const parts = (date: Date) => [
  date.getFullYear(),
  date.getMonth(),
  date.getDate(),
  date.getHours(),
  date.getMinutes(),
  date.getSeconds(),
  date.getMilliseconds(),
]

describe('getCalendarPeriodRange', () => {
  const now = new Date(2026, 10, 28, 15, 27, 20, 123)

  it('returns the local calendar day, not a rolling 24-hour window', () => {
    const { start, end } = getCalendarPeriodRange('day', now)
    expect(parts(start)).toEqual([2026, 10, 28, 0, 0, 0, 0])
    expect(parts(end)).toEqual([2026, 10, 28, 23, 59, 59, 999])
  })

  it('returns the containing Sunday-to-Saturday calendar week', () => {
    const { start, end } = getCalendarPeriodRange('week', now)
    expect(parts(start)).toEqual([2026, 10, 22, 0, 0, 0, 0])
    expect(parts(end)).toEqual([2026, 10, 28, 23, 59, 59, 999])
  })

  it('keeps a calendar week intact when it crosses a month boundary', () => {
    const { start, end } = getCalendarPeriodRange(
      'week',
      new Date(2026, 11, 1, 12, 0, 0)
    )
    expect(parts(start)).toEqual([2026, 10, 29, 0, 0, 0, 0])
    expect(parts(end)).toEqual([2026, 11, 5, 23, 59, 59, 999])
  })

  it('returns the whole current calendar month', () => {
    const { start, end } = getCalendarPeriodRange('month', now)
    expect(parts(start)).toEqual([2026, 10, 1, 0, 0, 0, 0])
    expect(parts(end)).toEqual([2026, 10, 30, 23, 59, 59, 999])
  })
})
