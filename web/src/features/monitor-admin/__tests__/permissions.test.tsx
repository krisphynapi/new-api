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
import { cleanup, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'

import {
  DEFAULT_CONFIG,
  type MonitorConfig,
} from '@/features/model-monitor/config'
import type { AdminPermissionMatrix } from '@/lib/admin-permissions'
import { api } from '@/lib/api'
import { ROLE } from '@/lib/roles'
import { useAuthStore } from '@/stores/auth-store'

import { MonitorAdmin } from '../index'

const MONITOR_CONFIG_FIXTURE: MonitorConfig = {
  ...DEFAULT_CONFIG,
  thresholds: { green: 85, yellow: 65 },
  groupProbe: { height: 40, width: 3, count: 100 },
}

function mockApiResponses() {
  const getSpy = vi.spyOn(api, 'get').mockImplementation(async (url) => {
    if (url === '/api/model-monitor/config') {
      return {
        data: {
          success: true,
          data: JSON.stringify(MONITOR_CONFIG_FIXTURE),
        },
      }
    }
    if (url === '/api/pricing') {
      return {
        data: {
          group_ratio: { default: 1, vip: 2 },
          monitor_excluded_groups: [],
        },
      }
    }
    return { data: { success: true, data: null } }
  })
  const putSpy = vi.spyOn(api, 'put').mockResolvedValue({
    data: { success: true, data: null },
  })
  return { getSpy, putSpy }
}

function renderMonitorAdmin(adminPermissions: AdminPermissionMatrix) {
  useAuthStore.getState().auth.setUser({
    id: 2,
    username: 'sub-admin',
    role: ROLE.ADMIN,
    permissions: { admin_permissions: adminPermissions },
  })
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  render(
    <QueryClientProvider client={queryClient}>
      <MonitorAdmin />
    </QueryClientProvider>
  )
}

describe('MonitorAdmin simplified settings', () => {
  afterEach(() => {
    cleanup()
    vi.restoreAllMocks()
    useAuthStore.getState().auth.reset()
  })

  it('shows only flat essential settings without rounded cards or decorative colors', async () => {
    const { getSpy } = mockApiResponses()
    renderMonitorAdmin({ model: { read: true } })

    const thresholdHeading = await screen.findByRole('heading', {
      name: 'Thresholds',
    })
    const root = thresholdHeading.closest('.divide-y') as HTMLElement | null
    expect(root).not.toBeNull()
    expect(root).not.toHaveClass('rounded-lg')
    expect(
      root?.querySelector('.rounded-lg, .rounded-xl, .rounded-full')
    ).not.toBeInTheDocument()
    expect(
      screen.queryByRole('heading', { name: 'Number colors' })
    ).not.toBeInTheDocument()
    for (const removed of [
      'Ping',
      'Default frequency',
      'Per-model frequency',
      'Overall ranking',
      'Success rate ranking',
      'Latency ranking',
      'Throughput ranking',
      'Concurrency & priority',
    ]) {
      expect(
        screen.queryByRole('button', { name: new RegExp(`^${removed}`) })
      ).not.toBeInTheDocument()
    }
    expect(getSpy).not.toHaveBeenCalledWith('/api/priority-queue/config')
    expect(getSpy).not.toHaveBeenCalledWith('/api/model-monitor/models')
  })

  it('keeps controls read-only without settings_models:write', async () => {
    const { putSpy } = mockApiResponses()
    renderMonitorAdmin({ model: { read: true } })

    expect(
      screen.queryByRole('button', { name: 'Save' })
    ).not.toBeInTheDocument()
    expect(
      await screen.findByRole('checkbox', { name: 'vip' })
    ).toHaveAttribute('aria-disabled', 'true')
    expect(await screen.findByLabelText(/Green threshold/)).toBeDisabled()
    expect(
      await screen.findByLabelText('Group probe height (px)')
    ).toBeDisabled()
    expect(putSpy).not.toHaveBeenCalled()
  })

  it('saves thresholds and group probe without dropping legacy config fields', async () => {
    const { putSpy } = mockApiResponses()
    const user = userEvent.setup()
    renderMonitorAdmin({
      model: { read: true },
      settings_models: { write: true },
    })

    const saveButton = await screen.findByRole('button', { name: 'Save' })
    const greenInput = await screen.findByLabelText(/Green threshold/)
    await user.clear(greenInput)
    await user.type(greenInput, '90')
    const countInput = await screen.findByLabelText('Group probe count')
    await user.clear(countInput)
    await user.type(countInput, '180')
    await user.click(saveButton)

    await waitFor(() => expect(putSpy).toHaveBeenCalled())
    const [url, payload] = putSpy.mock.calls[0] as [
      string,
      { key: string; value: string },
    ]
    expect(url).toBe('/api/option/')
    expect(payload.key).toBe('model_monitor_config')
    const saved = JSON.parse(payload.value) as MonitorConfig
    expect(saved.thresholds.green).toBe(90)
    expect(saved.groupProbe?.count).toBe(180)
    expect(saved.rankConfigs).toEqual(MONITOR_CONFIG_FIXTURE.rankConfigs)
    expect(saved.tones).toEqual(MONITOR_CONFIG_FIXTURE.tones)
  })

  it('hides all settings when the user cannot read models', async () => {
    const { getSpy } = mockApiResponses()
    renderMonitorAdmin({ priority_queue: { read: true } })
    await waitFor(() => {
      expect(screen.queryByText('Thresholds')).not.toBeInTheDocument()
    })
    expect(getSpy).not.toHaveBeenCalledWith('/api/model-monitor/config')
  })
})
