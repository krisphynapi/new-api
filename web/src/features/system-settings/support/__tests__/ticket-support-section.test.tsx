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
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { TicketSupportSection } from '../ticket-support-section'

const mockGet = vi.fn()
const mockPut = vi.fn()

vi.mock('@/lib/api', () => ({
  api: {
    get: (...args: unknown[]) => mockGet(...args),
    put: (...args: unknown[]) => mockPut(...args),
  },
}))

vi.mock('@/lib/admin-permissions', () => ({
  hasPermission: () => true,
}))

vi.mock('@/stores/auth-store', () => ({
  useAuthStore: (selector: (state: unknown) => unknown) =>
    selector({ auth: { user: { id: 1, role: 100 } } }),
}))

vi.mock('@/features/tickets/admin/components/knowledge-manager', () => ({
  KnowledgeManager: () => <div data-testid='knowledge-manager' />,
}))

function renderSection() {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  return render(
    <QueryClientProvider client={client}>
      <TicketSupportSection />
    </QueryClientProvider>
  )
}

describe('TicketSupportSection', () => {
  beforeEach(() => {
    mockGet.mockReset()
    mockPut.mockReset()
    mockPut.mockResolvedValue({ data: { success: true } })
  })

  it('renders the bot settings when /api/option/ returns the wrapped response shape', async () => {
    // 后端返回 { success, message, data: [...] }；若前端把整个响应体
    // 当数组用，会抛 "data.map is not a function" 导致整页白屏。
    mockGet.mockResolvedValue({
      data: {
        success: true,
        message: '',
        data: [
          { key: 'ticket_setting.enabled', value: 'true' },
          { key: 'ticket_setting.model', value: 'gpt-4o-mini' },
          { key: 'ticket_setting.api_key_configured', value: 'true' },
        ],
      },
    })

    renderSection()

    // 等「已配置」提示出现：它依赖 query 数据落到组件后的副作用，
    // 不能只等 KnowledgeManager（它是 mock，永远立即渲染）。
    await waitFor(() => {
      expect(
        screen.getByText(
          'A key is already configured. It is not shown for security reasons.'
        )
      ).toBeInTheDocument()
    })
    expect(screen.getByTestId('knowledge-manager')).toBeInTheDocument()
    // 密钥不回显：输入框保持为空
    expect(screen.getByLabelText('API key')).toHaveValue('')
  })

  it('renders without crashing when the option payload is not an array', async () => {
    mockGet.mockResolvedValue({ data: { success: false, message: 'nope' } })

    renderSection()

    await waitFor(() => {
      expect(screen.getByLabelText('API key')).toBeInTheDocument()
    })
    expect(screen.getByTestId('knowledge-manager')).toBeInTheDocument()
    // 未配置时不应显示「已配置」提示
    expect(
      screen.queryByText(
        'A key is already configured. It is not shown for security reasons.'
      )
    ).not.toBeInTheDocument()
  })
})
