/*
Copyright (C) 2023-2026 QuantumNous

This program is free software: you can redistribute it and/or modify
it under the terms of the GNU Affero General Public License as
published by the Free Software Foundation, either version 3 of the License, or
(at your option) any later version.

This program is distributed in the hope that it will be useful,
but WITHOUT ANY WARRANTY; without even the implied warranty of
MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE. See the
GNU Affero General Public License for more details.

You should have received a copy of the GNU Affero General Public License
along with this program. If not, see <https://www.gnu.org/licenses/>.

For commercial licensing, please contact support@quantumnous.com
*/
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it } from 'vitest'

import { UserBanReasonCell } from '../user-ban-reason-cell'

const reason = {
  user_id: 42,
  username: 'vxf5o7w5h',
  status: 2,
  remark: '风控自动处置：批量命名模式注册',
  banned_at: 1788840000,
  events: [
    {
      id: 7,
      rule_key: 'rapid_register',
      level: 'high' as const,
      user_id: 42,
      target_type: 'ip',
      target_value: '1.2.3.4',
      title: '同 IP 注册间隔仅 22 秒',
      evidence: 'ip=1.2.3.4 count=3',
      status: 'handled' as const,
      handled_by: 1,
      handled_at: 1788840100,
      handle_note: '批量处置',
      created_at: 1788839000,
      updated_at: 1788840100,
    },
  ],
}

describe('UserBanReasonCell', () => {
  it('shows the ban reason text in the cell for a banned account', () => {
    render(<UserBanReasonCell userId={42} username='vxf5o7w5h' reason={reason} />)
    expect(
      screen.getByText('风控自动处置：批量命名模式注册')
    ).toBeInTheDocument()
  })

  it('shows a neutral marker for an account without restrictions', () => {
    render(<UserBanReasonCell userId={7} username='fine-user' />)
    expect(screen.getByText('No restrictions')).toBeInTheDocument()
  })

  it('reveals the account, the trigger and the linked risk event on click', async () => {
    const user = userEvent.setup()
    render(<UserBanReasonCell userId={42} username='vxf5o7w5h' reason={reason} />)

    await user.click(screen.getByText('风控自动处置：批量命名模式注册'))

    // 牵扯到的账号：用户名 + ID
    expect(screen.getByText('vxf5o7w5h')).toBeInTheDocument()
    expect(screen.getByText('42')).toBeInTheDocument()
    // 触发原因
    expect(screen.getByText('Triggered by')).toBeInTheDocument()
    // 关联的风控事件：标题与证据
    expect(screen.getByText('同 IP 注册间隔仅 22 秒')).toBeInTheDocument()
    expect(screen.getByText('ip=1.2.3.4 count=3')).toBeInTheDocument()
  })

  it('tells the user when a ban has no linked risk event', async () => {
    const user = userEvent.setup()
    render(
      <UserBanReasonCell
        userId={43}
        username='manual-ban'
        reason={{
          user_id: 43,
          username: 'manual-ban',
          status: 2,
          remark: '管理员手动封禁',
          banned_at: 0,
          events: [],
        }}
      />
    )

    await user.click(screen.getByText('管理员手动封禁'))
    expect(
      screen.getByText('No risk events linked to this account.')
    ).toBeInTheDocument()
  })
})
