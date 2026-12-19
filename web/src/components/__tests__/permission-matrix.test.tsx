/*
Copyright (C) 2023-2026 QuantumNous

This program is free software: you can redistribute it and/or modify
it under the terms of the GNU Affero General Public License as published by
the Free Software Foundation, either version 3 of the License, or
(at your option) any later version.

This program is distributed in the hope that it will be useful,
but WITHOUT ANY WARRANTY; without even the implied warranty of
MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE. See the
GNU Affero General Public License for more details.

You should have received a copy of the GNU Affero General Public License
along with this program. If not, see <https://www.gnu.org/licenses/>.

For commercial licensing, please contact support@quantumnous.com
*/
import i18next from 'i18next'
import { cleanup, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useState } from 'react'
import { afterEach, expect, it, vi } from 'vitest'

import zh from '@/i18n/locales/zh.json'
import zhTW from '@/i18n/locales/zh-TW.json'
import {
  ADMIN_HIGH_RISK_PERMISSION_KEYS,
  type AdminPermissionMatrix,
} from '@/lib/admin-permissions'

import {
  PermissionMatrix,
  type PermissionMatrixGroup,
} from '../permission-matrix'

const groups: PermissionMatrixGroup[] = [
  {
    key: 'users-security',
    labelKey: 'Users & Account Security',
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
          {
            action: 'quota_write',
            label_key: 'Adjust user balance',
            description_key: "Adjust another user's balance.",
            economic: true,
          },
          {
            action: 'write',
            label_key: 'Edit users',
            description_key: 'Edit user profiles.',
          },
        ],
      },
      {
        resource: 'qq_binding',
        label_key: 'QQ Account Bindings',
        actions: [
          {
            action: 'unbind',
            label_key: 'Unbind QQ accounts',
            description_key: 'Unbind QQ accounts.',
          },
        ],
      },
    ],
  },
]

const highRiskPermissionKeys = new Set(['user:delete', 'qq_binding:unbind'])

afterEach(async () => {
  cleanup()
  await i18next.changeLanguage('en')
})

it.each([
  ['zhCN', zh.translation, '高风险权限', '单独选择'],
  ['zhTW', zhTW.translation, '高風險權限', '個別選擇'],
] as const)(
  'renders translated high-risk guidance for %s',
  async (language, translation, title, selection) => {
    await i18next.addResourceBundle(
      language,
      'translation',
      translation,
      true,
      true
    )
    await i18next.changeLanguage(language)
    render(
      <PermissionMatrix
        groups={groups}
        highRiskPermissionKeys={highRiskPermissionKeys}
        value={{ user: {}, qq_binding: {} }}
        onChange={vi.fn()}
      />
    )

    expect(screen.getAllByText(title).length).toBeGreaterThan(0)
    expect(screen.getAllByText(selection).length).toBeGreaterThan(0)
    expect(
      screen.getByText(
        translation['High-risk permissions are excluded from group selection.']
      )
    ).toBeVisible()
  }
)

afterEach(cleanup)

it('group selection and clearing preserve every high-risk permission', async () => {
  const onChange = vi.fn<(value: AdminPermissionMatrix) => void>()
  function Harness() {
    const [value, setValue] = useState<AdminPermissionMatrix>({
      user: { delete: true, quota_write: true, read: true },
      qq_binding: { unbind: false },
    })
    return (
      <PermissionMatrix
        groups={groups}
        highRiskPermissionKeys={highRiskPermissionKeys}
        value={value}
        onChange={(next) => {
          onChange(next)
          setValue(next)
        }}
      />
    )
  }
  render(<Harness />)

  expect(screen.getByText('Standard 1 / 2')).toBeVisible()
  expect(screen.getByText('High-risk 2 / 3')).toBeVisible()

  const selectStandard = screen.getByRole('button', {
    name: 'Select standard',
  })
  await userEvent.click(selectStandard)
  expect(onChange).toHaveBeenLastCalledWith({
    user: { delete: true, quota_write: true, read: true, write: true },
    qq_binding: { unbind: false },
  })

  await userEvent.click(screen.getByRole('button', { name: 'Clear standard' }))
  expect(onChange).toHaveBeenLastCalledWith({
    user: { delete: true, quota_write: true, read: false, write: false },
    qq_binding: { unbind: false },
  })
  expect(screen.getByText('Standard 0 / 2')).toBeVisible()
  expect(screen.getByText('High-risk 2 / 3')).toBeVisible()
})

it('the administrator matrix marks destructive permission grants as high-risk', () => {
  expect([...ADMIN_HIGH_RISK_PERMISSION_KEYS]).toEqual(
    expect.arrayContaining(['user:delete', 'user:quota_write'])
  )
})

it('high-risk permissions remain visible and can be granted individually by keyboard', async () => {
  const onChange = vi.fn<(value: AdminPermissionMatrix) => void>()
  function Harness() {
    const [value, setValue] = useState<AdminPermissionMatrix>({
      user: { read: false, delete: false },
    })
    return (
      <PermissionMatrix
        groups={groups}
        highRiskPermissionKeys={highRiskPermissionKeys}
        value={value}
        onChange={(next) => {
          onChange(next)
          setValue(next)
        }}
      />
    )
  }
  render(<Harness />)

  const deletePermission = screen.getByRole('button', {
    name: 'Delete users',
  })
  expect(deletePermission).toBeVisible()
  for (let i = 0; i < 6; i++) await userEvent.tab()
  expect(deletePermission).toHaveFocus()
  await userEvent.keyboard(' ')

  expect(onChange).toHaveBeenLastCalledWith({
    user: { read: false, delete: true },
  })
})

it('filtered group selection changes visible standard permissions only', async () => {
  const onChange = vi.fn<(value: AdminPermissionMatrix) => void>()
  function Harness() {
    const [value, setValue] = useState<AdminPermissionMatrix>({
      user: { read: true, write: false, delete: false },
      qq_binding: { unbind: false },
    })
    return (
      <PermissionMatrix
        groups={groups}
        actionFilterEnabled
        highRiskPermissionKeys={highRiskPermissionKeys}
        value={value}
        onChange={(next) => {
          onChange(next)
          setValue(next)
        }}
      />
    )
  }
  render(<Harness />)

  await userEvent.click(
    screen.getByRole('button', { name: 'Write & management' })
  )
  await userEvent.click(screen.getByRole('button', { name: 'Select standard' }))

  expect(onChange).toHaveBeenLastCalledWith({
    user: { read: true, write: true, delete: false },
    qq_binding: { unbind: false },
  })
})

it('all three action filters keep their pressed state and show matching actions', async () => {
  const onChange = vi.fn<(value: AdminPermissionMatrix) => void>()
  render(
    <PermissionMatrix
      groups={groups}
      actionFilterEnabled
      highRiskPermissionKeys={highRiskPermissionKeys}
      value={{ user: {}, qq_binding: {} }}
      onChange={onChange}
    />
  )

  const all = screen.getByRole('button', { name: 'All permissions' })
  const read = screen.getByRole('button', { name: 'Read only' })
  const write = screen.getByRole('button', {
    name: 'Write & management',
  })

  expect(all).toHaveAttribute('aria-pressed', 'true')
  expect(screen.getByRole('button', { name: 'View users' })).toBeVisible()
  expect(screen.getByRole('button', { name: 'Delete users' })).toBeVisible()

  await userEvent.click(read)
  expect(read).toHaveAttribute('aria-pressed', 'true')
  expect(screen.getByRole('button', { name: 'View users' })).toBeVisible()
  expect(
    screen.queryByRole('button', { name: 'Delete users' })
  ).not.toBeInTheDocument()

  await userEvent.click(write)
  expect(write).toHaveAttribute('aria-pressed', 'true')
  expect(screen.queryByRole('button', { name: 'View users' })).toBeNull()
  expect(screen.getByRole('button', { name: 'Delete users' })).toBeVisible()

  await userEvent.click(all)
  expect(all).toHaveAttribute('aria-pressed', 'true')
  expect(screen.getByRole('button', { name: 'View users' })).toBeVisible()
})
