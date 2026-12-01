import { beforeEach, describe, expect, it, vi } from 'vitest'

import { getUserTokens } from '../api'

const { get } = vi.hoisted(() => ({ get: vi.fn() }))
vi.mock('@/lib/api', () => ({ api: { get } }))

describe('media key choices', () => {
  beforeEach(() => get.mockReset())
  it('loads all pages and keeps keys regardless of status and group', async () => {
    const first = Array.from({ length: 100 }, (_, i) => ({
      id: i + 1,
      name: `key-${i}`,
      group: 'other',
      status: i % 2 ? 1 : 2,
    }))
    get.mockResolvedValueOnce({
      data: { success: true, data: { total: 101, items: first } },
    })
    get.mockResolvedValueOnce({
      data: {
        success: true,
        data: {
          total: 101,
          items: [{ id: 101, name: 'last', group: 'auto', status: 2 }],
        },
      },
    })
    const keys = await getUserTokens()
    expect(keys).toHaveLength(101)
    expect(keys.at(-1)).toMatchObject({ id: 101, status: 2 })
    expect(get).toHaveBeenNthCalledWith(2, '/api/token/?p=2&size=100')
  })
  it('returns an empty selector for an account without keys', async () => {
    get.mockResolvedValueOnce({
      data: { success: true, data: { total: 0, items: [] } },
    })
    expect(await getUserTokens()).toEqual([])
  })
})
