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

import {
  groupPermissionResources,
  normalizeAdminPermissions,
  roleGrants,
} from '../admin-permissions'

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

describe('admin permission role baselines', () => {
  const catalog = {
    resources: [
      {
        resource: 'user',
        label_key: 'User Management',
        actions: [
          {
            action: 'read',
            label_key: 'View users',
            description_key: 'Read user accounts.',
          },
          {
            action: 'delete',
            label_key: 'Delete users',
            description_key: 'Delete user accounts.',
          },
        ],
      },
    ],
    roles: [
      {
        key: 'root',
        name: 'Root',
        built_in: true,
        superuser: true,
        grants: { user: { read: true, delete: true } },
      },
      {
        key: 'admin',
        name: 'Admin',
        built_in: true,
        superuser: false,
        grants: { user: { read: false, delete: false } },
      },
    ],
  }

  it('uses the admin role baseline and preserves explicit grants and revocations', () => {
    expect(roleGrants(catalog, 'admin')).toEqual({
      user: { read: false, delete: false },
    })
    expect(normalizeAdminPermissions(undefined, catalog)).toEqual({
      user: { read: false, delete: false },
    })
    expect(
      normalizeAdminPermissions({ user: { read: true } }, catalog)
    ).toEqual({ user: { read: true, delete: false } })
    expect(
      normalizeAdminPermissions(
        { user: { read: false, delete: true } },
        catalog
      )
    ).toEqual({ user: { read: false, delete: true } })
    expect(roleGrants(catalog, 'missing')).toEqual({})
  })
})
