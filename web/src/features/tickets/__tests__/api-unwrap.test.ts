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
import { describe, expect, it, vi } from 'vitest'

import { adminListKnowledge, adminListTickets } from '../api'

const mockGet = vi.fn()

vi.mock('@/lib/api', () => ({
  api: {
    get: (...args: unknown[]) => mockGet(...args),
    post: vi.fn(),
    put: vi.fn(),
    delete: vi.fn(),
  },
}))

// 回归：后端统一返回 { success, message, data } 信封。此前 api 层直接返回
// res.data，导致知识库列表拿到的是对象，渲染时抛 "entries.map is not a function"，
// 客服机器人设置整页白屏。
describe('tickets api unwraps the server envelope', () => {
  it('returns the knowledge array from a success envelope', async () => {
    mockGet.mockResolvedValueOnce({
      data: {
        success: true,
        data: [{ id: 1, title: '退款政策', content: '7 天无理由', enabled: true }],
      },
    })

    const entries = await adminListKnowledge()

    expect(Array.isArray(entries)).toBe(true)
    expect(entries).toHaveLength(1)
    expect(entries[0].title).toBe('退款政策')
  })

  it('falls back to an empty array when the payload is not a list', async () => {
    mockGet.mockResolvedValueOnce({ data: { success: true, data: null } })

    const entries = await adminListKnowledge()

    expect(entries).toEqual([])
  })

  it('exposes ticket list items after unwrapping', async () => {
    mockGet.mockResolvedValueOnce({
      data: {
        success: true,
        data: { items: [{ id: 7, subject: '登录异常' }], total: 1, page: 1, size: 20 },
      },
    })

    const result = await adminListTickets()

    expect(result.items).toHaveLength(1)
    expect(result.total).toBe(1)
  })

  it('throws when the server reports failure instead of rendering broken data', async () => {
    mockGet.mockResolvedValueOnce({
      data: { success: false, message: '权限不足' },
    })

    await expect(adminListKnowledge()).rejects.toThrow('权限不足')
  })
})
