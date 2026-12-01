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
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render } from '@testing-library/react'
import { describe, expect, it } from 'vitest'

import { SettingsPageProvider } from '@/features/system-settings/components/settings-page-context'

import { RankingsSection } from '../rankings-section'
import { RANKINGS_OPTION_KEYS } from '../rankings-option-keys'

function renderSection(enabled: boolean) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  // 保存按钮通过 portal 渲染到页面头部，这里提供容器以便渲染。
  const actions = document.createElement('div')
  document.body.appendChild(actions)
  return render(
    <QueryClientProvider client={client}>
      <SettingsPageProvider actionsContainer={actions}>
        <RankingsSection
          defaultValues={{
            'console_setting.rankings_models_enabled': enabled,
            'console_setting.rankings_vendors_enabled': enabled,
            'console_setting.rankings_pulse_enabled': enabled,
            'console_setting.rankings_hot_users_enabled': enabled,
            'console_setting.rankings_sponsors_enabled': enabled,
          }}
        />
      </SettingsPageProvider>
    </QueryClientProvider>
  )
}

describe('ranking boards settings', () => {
  it('binds each switch to its stored value', () => {
    // 回归：表单字段名若直接用带点的 option key，react-hook-form 会当成嵌套
    // 路径取值，field.value 恒为 undefined → 提交校验失败 → 保存按钮毫无反应。
    // 这里断言开关确实拿到了 defaultValues 的值。
    renderSection(true)

    const switches = document.querySelectorAll('[role="switch"]')
    expect(switches).toHaveLength(5)
    for (const control of switches) {
      expect(control).toHaveAttribute('aria-checked', 'true')
    }
  })

  it('maps every form field to its dotted option key', () => {
    // 表单字段名必须是简单名字，option key 在提交时才映射回带点的形式。
    expect(RANKINGS_OPTION_KEYS).toEqual({
      modelsEnabled: 'console_setting.rankings_models_enabled',
      vendorsEnabled: 'console_setting.rankings_vendors_enabled',
      pulseEnabled: 'console_setting.rankings_pulse_enabled',
      hotUsersEnabled: 'console_setting.rankings_hot_users_enabled',
      sponsorsEnabled: 'console_setting.rankings_sponsors_enabled',
    })
    for (const key of Object.keys(RANKINGS_OPTION_KEYS)) {
      expect(key).not.toContain('.')
    }
  })

  it('reflects a disabled board as unchecked', () => {
    renderSection(false)

    const switches = document.querySelectorAll('[role="switch"]')
    expect(switches).toHaveLength(5)
    for (const control of switches) {
      expect(control).toHaveAttribute('aria-checked', 'false')
    }
  })
})
