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

import { groupPermissionResources } from '../admin-permissions'

describe('groupPermissionResources', () => {
  it('groups resources into task-oriented permission categories', () => {
    const groups = groupPermissionResources([
      { resource: 'user', label_key: 'User Management', actions: [] },
      { resource: 'billing_order', label_key: 'Billing: orders', actions: [] },
      { resource: 'risk_ban', label_key: 'Risk: ban accounts', actions: [] },
      { resource: 'new_resource', label_key: 'New resource', actions: [] },
    ])

    expect(groups.map(({ key }) => key)).toEqual([
      'users-security',
      'billing-assets',
      'risk-compliance',
      'other-permissions',
    ])
    expect(groups[0].resources.map(({ resource }) => resource)).toEqual([
      'user',
    ])
    expect(groups[1].resources.map(({ resource }) => resource)).toEqual([
      'billing_order',
    ])
    expect(groups[2].resources.map(({ resource }) => resource)).toEqual([
      'risk_ban',
    ])
    expect(groups[3].resources.map(({ resource }) => resource)).toEqual([
      'new_resource',
    ])
  })
})
