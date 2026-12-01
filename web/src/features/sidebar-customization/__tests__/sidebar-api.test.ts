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

For commercial licensing, please contact support@quantumnous.com
*/
import { beforeEach, describe, expect, it, vi } from 'vitest'

const getStatusMock = vi.fn()

vi.mock('@/lib/api', () => ({
  api: { get: vi.fn(), put: vi.fn() },
  getStatus: (...args: unknown[]) => getStatusMock(...args),
}))

import { getSidebarStructureFor } from '../api'

describe('getSidebarStructureFor', () => {
  beforeEach(() => {
    getStatusMock.mockReset()
  })

  it('parses SidebarStructure from the unwrapped /api/status data envelope', async () => {
    getStatusMock.mockResolvedValue({
      SidebarStructure: JSON.stringify({
        sections: [
          { id: 'general', items: [{ id: 'keys', title: 'API Keys', url: '/keys' }] },
        ],
      }),
    })

    const result = await getSidebarStructureFor('main')

    expect(result?.sections?.[0]?.id).toBe('general')
  })

  it('reads SidebarStructureSystem for the system scope', async () => {
    getStatusMock.mockResolvedValue({
      SidebarStructure: JSON.stringify({ sections: [{ id: 'general', items: [] }] }),
      SidebarStructureSystem: JSON.stringify({
        sections: [{ id: 'system-settings', items: [] }],
      }),
    })

    const result = await getSidebarStructureFor('system')

    expect(result?.sections?.[0]?.id).toBe('system-settings')
  })

  it('returns null when the status field is absent', async () => {
    getStatusMock.mockResolvedValue({})

    expect(await getSidebarStructureFor('main')).toBeNull()
  })
})
