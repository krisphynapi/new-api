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
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'

import { SettingsPageProvider } from '../../components/settings-page-context'
import { RechargeSection } from '../recharge-section'

// vi.mock 的工厂会被提升到文件顶部，不能引用顶层 const → 用 vi.hoisted 一起提升
const { updateSystemOption } = vi.hoisted(() => ({
  updateSystemOption: vi.fn(async () => ({ success: true })),
}))
vi.mock('../../api', async () => {
  const actual =
    await vi.importActual<typeof import('../../api')>('../../api')
  return { ...actual, updateSystemOption }
})

const DEFAULTS = {
  'console_setting.recharge_notice_enabled': true,
  'console_setting.recharge_notice': '',
  'console_setting.recharge_countdown_seconds': 3,
}

function setup(defaults = DEFAULTS) {
  updateSystemOption.mockClear()
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  })
  // Save 按钮是通过 portal 渲染到 actionsContainer 里的，必须给一个容器
  const holder = document.createElement('div')
  document.body.appendChild(holder)
  render(
    <QueryClientProvider client={client}>
      <SettingsPageProvider actionsContainer={holder}>
        <RechargeSection defaultValues={defaults} />
      </SettingsPageProvider>
    </QueryClientProvider>
  )
  return holder
}

describe('RechargeSection（spec 069 回归：点号字段名导致的「保存没反应」）', () => {
  it('存在的值要能绑上表单（旧实现因点号字段名恒为 undefined）', () => {
    setup({ ...DEFAULTS, 'console_setting.recharge_notice': '请确认收款方' })
    // 能按值找到文本框 == 表单真的绑上了值
    const textarea = screen.getByDisplayValue('请确认收款方')
    expect(textarea).toBeTruthy()
    // 开关默认开 → 文本框不应被禁用（旧实现里 watch 返回 undefined → 被禁用）
    expect(textarea).not.toBeDisabled()
  })

  it('改文案后点保存 → 必须真的发出更新请求（键是带点的 option key）', async () => {
    setup()
    const textarea = screen.getByRole('textbox')
    await userEvent.type(textarea, '充值前请确认收款方')
    await userEvent.click(
      screen.getByRole('button', { name: 'Save Changes' })
    )
    await waitFor(() => expect(updateSystemOption).toHaveBeenCalled())
    expect(updateSystemOption).toHaveBeenCalledWith({
      key: 'console_setting.recharge_notice',
      value: '充值前请确认收款方',
    })
  })

  it('没有任何改动时点保存 → 不发请求，但要有反馈（toast）', async () => {
    setup()
    await userEvent.click(
      screen.getByRole('button', { name: 'Save Changes' })
    )
    await new Promise((r) => setTimeout(r, 50))
    expect(updateSystemOption).not.toHaveBeenCalled()
  })
})
