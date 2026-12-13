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
import { beforeEach, describe, expect, test } from 'vitest'

import { ROLE } from '@/lib/roles'

import {
  canSwitchDashboardViewScope,
  defaultDashboardViewScope,
  DASHBOARD_VIEW_SCOPE_STORAGE_KEY,
  getSavedDashboardViewScope,
  saveDashboardViewScope,
} from '../view-scope'

beforeEach(() => {
  window.localStorage.clear()
})

describe('dashboard view scope', () => {
  test('managers default to the site-wide view, everyone else to personal', () => {
    expect(defaultDashboardViewScope(ROLE.ADMIN)).toBe('all')
    expect(defaultDashboardViewScope(ROLE.SUPER_ADMIN)).toBe('all')
    expect(defaultDashboardViewScope(ROLE.USER)).toBe('self')
    expect(defaultDashboardViewScope(ROLE.GUEST)).toBe('self')

    expect(canSwitchDashboardViewScope(ROLE.ADMIN)).toBe(true)
    expect(canSwitchDashboardViewScope(ROLE.USER)).toBe(false)
  })

  test('remembers the chosen scope for managers', () => {
    saveDashboardViewScope('self')
    expect(getSavedDashboardViewScope(ROLE.ADMIN)).toBe('self')

    saveDashboardViewScope('all')
    expect(getSavedDashboardViewScope(ROLE.SUPER_ADMIN)).toBe('all')
  })

  test('a cached site-wide scope never leaks to a downgraded account', () => {
    saveDashboardViewScope('all')
    expect(getSavedDashboardViewScope(ROLE.USER)).toBe('self')
  })

  test('unknown stored values fall back to the role default', () => {
    window.localStorage.setItem(DASHBOARD_VIEW_SCOPE_STORAGE_KEY, 'everyone')
    expect(getSavedDashboardViewScope(ROLE.ADMIN)).toBe('all')
  })
})
