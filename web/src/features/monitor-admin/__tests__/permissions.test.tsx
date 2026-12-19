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
import {
  cleanup,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { api } from '@/lib/api'
import type { AdminPermissionMatrix } from '@/lib/admin-permissions'
import { ROLE } from '@/lib/roles'
import { useAuthStore } from '@/stores/auth-store'
import {
  DEFAULT_CONFIG,
  type MonitorConfig,
} from '@/features/model-monitor/config'

import { MonitorAdmin } from '../index'
import type { PriorityQueueConfig, PriorityQueueStatus } from '../api'

const MONITOR_CONFIG_FIXTURE: MonitorConfig = {
  ...DEFAULT_CONFIG,
  rankConfigs: {
    ...DEFAULT_CONFIG.rankConfigs,
    overall: {
      ...DEFAULT_CONFIG.rankConfigs.overall,
      conditions: [
        {
          id: 'cond-1',
          metric: 'success_rate',
          op: 'gte',
          value: 95,
          enabled: true,
        },
      ],
    },
  },
}

const PRIORITY_CONFIG_FIXTURE: PriorityQueueConfig = {
  enabled: true,
  global_concurrency: 10,
  default_concurrency: 2,
  default_queue_timeout_ms: 1000,
  groups: {
    vip: {
      concurrency: 5,
      priority: 10,
      queue_timeout_ms: 500,
    },
  },
}

const PRIORITY_STATUS_FIXTURE: PriorityQueueStatus = {
  in_flight: 1,
  waiting: 0,
  global_cap: 10,
  granted_total: 5,
  rejected_total: 0,
  timed_out_total: 0,
  max_wait_ms: 0,
  per_group: { vip: 1 },
  waiting_by_group: {},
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
    if (url === '/api/model-monitor/models') {
      return { data: { success: true, data: ['gpt-4o'] } }
    }
    if (url === '/api/pricing') {
      return {
        data: {
          group_ratio: { default: 1, vip: 2 },
          monitor_excluded_groups: [],
        },
      }
    }
    if (url === '/api/priority-queue/config') {
      return {
        data: {
          success: true,
          data: PRIORITY_CONFIG_FIXTURE,
        },
      }
    }
    if (url === '/api/priority-queue/status') {
      return {
        data: {
          success: true,
          enabled: true,
          status: PRIORITY_STATUS_FIXTURE,
        },
      }
    }
    return { data: { success: true, data: null } }
  })
  const putSpy = vi.spyOn(api, 'put').mockResolvedValue({
    data: { success: true, data: PRIORITY_CONFIG_FIXTURE },
  })
  return { getSpy, putSpy }
}

function renderMonitorAdmin(adminPermissions: AdminPermissionMatrix) {
  useAuthStore.getState().auth.setUser({
    id: 2,
    username: 'sub-admin',
    role: ROLE.ADMIN,
    permissions: {
      admin_permissions: adminPermissions,
    },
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

function getCardContainer(title: string): HTMLElement {
  const header = screen.getByRole('button', { name: new RegExp(`^${title}`) })
  const card = header.closest('[data-slot="card"]')
  if (!(card instanceof HTMLElement)) {
    throw new Error(`Card container not found for ${title}`)
  }
  return card
}

describe('MonitorAdmin permissions', () => {
  afterEach(() => {
    cleanup()
    vi.restoreAllMocks()
    useAuthStore.getState().auth.reset()
  })

  it('renders ModelMonitorSettingsSection read-only without PriorityQueueCard when user only has model:read', async () => {
    const { getSpy, putSpy } = mockApiResponses()
    const user = userEvent.setup()

    renderMonitorAdmin({ model: { read: true } })

    const thresholdsToggle = await screen.findByRole('button', {
      name: 'Thresholds',
    })
    expect(screen.queryByText('Concurrency & priority')).not.toBeInTheDocument()
    expect(getSpy).not.toHaveBeenCalledWith('/api/priority-queue/config')
    expect(
      screen.queryByRole('button', { name: 'Save' })
    ).not.toBeInTheDocument()

    await user.click(
      screen.getByRole('button', { name: 'Groups shown in model status' })
    )
    const vipCheckbox = await screen.findByRole('checkbox', { name: 'vip' })
    expect(vipCheckbox).toHaveAttribute('aria-disabled', 'true')
    await user.click(vipCheckbox)
    expect(putSpy).not.toHaveBeenCalled()

    await user.click(thresholdsToggle)
    expect(await screen.findByLabelText(/Green threshold/)).toBeDisabled()
    expect(screen.getByLabelText(/Yellow threshold/)).toBeDisabled()

    await user.click(screen.getByRole('button', { name: 'Probe' }))
    expect(await screen.findByLabelText('Probe height (px)')).toBeDisabled()

    await user.click(screen.getByRole('button', { name: 'Group probe' }))
    expect(
      await screen.findByLabelText('Group probe height (px)')
    ).toBeDisabled()

    await user.click(screen.getByRole('button', { name: 'Number colors' }))
    const colorsCard = getCardContainer('Number colors')
    for (const button of within(colorsCard).getAllByRole('button', {
      name: 'Emerald',
    })) {
      expect(button).toBeDisabled()
    }

    await user.click(screen.getByRole('button', { name: 'Ping' }))
    expect(
      await screen.findByRole('checkbox', { name: 'Enable ping' })
    ).toBeDisabled()
    expect(screen.getByRole('checkbox', { name: 'Streaming' })).toBeDisabled()
    expect(screen.getByRole('checkbox', { name: 'Tool call' })).toBeDisabled()
    expect(screen.getByLabelText('Random length (chars)')).toBeDisabled()

    await user.click(screen.getByRole('button', { name: 'Default frequency' }))
    const defaultFreqCard = getCardContainer('Default frequency')
    for (const input of within(defaultFreqCard).getAllByRole('spinbutton')) {
      expect(input).toBeDisabled()
    }

    await user.click(
      screen.getByRole('button', { name: 'Per-model frequency' })
    )
    expect(await screen.findByPlaceholderText('Search models')).toBeEnabled()

    await user.click(screen.getByRole('button', { name: /Overall ranking/ }))
    const overallCard = getCardContainer('Overall ranking')
    expect(
      await within(overallCard).findByRole('button', { name: 'Add condition' })
    ).toBeDisabled()
    expect(within(overallCard).getByLabelText('Success rate')).toBeDisabled()
    expect(within(overallCard).getByRole('checkbox')).toBeDisabled()
    for (const select of within(overallCard).getAllByRole('combobox')) {
      expect(select).toBeDisabled()
    }
    expect(
      within(overallCard).getByRole('button', { name: 'Delete' })
    ).toBeDisabled()

    await user.click(
      screen.getByRole('button', { name: /Success rate ranking/ })
    )
    const successRateCard = getCardContainer('Success rate ranking')
    expect(
      await within(successRateCard).findByLabelText('Sort direction')
    ).toBeDisabled()
  })

  it('renders Save button and enabled inputs when user has model:read and settings_models:write', async () => {
    mockApiResponses()
    const user = userEvent.setup()

    renderMonitorAdmin({
      model: { read: true },
      settings_models: { write: true },
    })

    const saveButton = await screen.findByRole('button', { name: 'Save' })
    expect(saveButton).toBeEnabled()
    expect(screen.queryByText('Concurrency & priority')).not.toBeInTheDocument()

    await user.click(
      screen.getByRole('button', { name: 'Groups shown in model status' })
    )
    const vipCheckbox = await screen.findByRole('checkbox', { name: 'vip' })
    expect(vipCheckbox).not.toHaveAttribute('aria-disabled', 'true')

    await user.click(screen.getByRole('button', { name: 'Thresholds' }))
    expect(await screen.findByLabelText(/Green threshold/)).toBeEnabled()

    await user.click(screen.getByRole('button', { name: 'Ping' }))
    expect(
      await screen.findByRole('checkbox', { name: 'Enable ping' })
    ).toBeEnabled()

    await user.click(screen.getByRole('button', { name: /Overall ranking/ }))
    const overallCard = getCardContainer('Overall ranking')
    expect(
      await within(overallCard).findByRole('button', { name: 'Add condition' })
    ).toBeEnabled()
    expect(
      within(overallCard).getByRole('button', { name: 'Delete' })
    ).toBeEnabled()

    await user.click(
      screen.getByRole('button', { name: /Success rate ranking/ })
    )
    const successRateCard = getCardContainer('Success rate ranking')
    expect(
      await within(successRateCard).findByLabelText('Sort direction')
    ).toBeEnabled()
  })

  it('keeps monitor settings read-only when only the old option permission is granted', async () => {
    mockApiResponses()
    renderMonitorAdmin({ model: { read: true }, option: { write: true } })

    await screen.findByRole('button', { name: 'Thresholds' })
    await userEvent
      .setup()
      .click(screen.getByRole('button', { name: 'Thresholds' }))
    expect(await screen.findByLabelText(/Green threshold/)).toBeDisabled()
  })

  it('renders PriorityQueueCard read-only without ModelMonitorSettingsSection when user only has priority_queue:read', async () => {
    const { getSpy } = mockApiResponses()

    renderMonitorAdmin({ priority_queue: { read: true } })

    await screen.findByText('vip')
    expect(screen.queryByText('Thresholds')).not.toBeInTheDocument()
    expect(getSpy).not.toHaveBeenCalledWith('/api/model-monitor/config')

    expect(screen.getByText('Read only')).toBeVisible()
    const toggle = screen.getByRole('switch')
    expect(toggle).toHaveAttribute('aria-disabled', 'true')

    expect(
      screen.getByLabelText('Global concurrency (0 = unlimited)')
    ).toBeDisabled()
    expect(screen.getByLabelText('Default group concurrency')).toBeDisabled()
    expect(screen.getByLabelText('Default queue timeout (ms)')).toBeDisabled()

    const card = getCardContainer('Concurrency & priority')
    for (const input of within(card).getAllByRole('spinbutton')) {
      expect(input).toBeDisabled()
    }
    expect(within(card).getByRole('combobox')).toBeDisabled()
    expect(
      within(card).getByRole('button', { name: 'Add group' })
    ).toBeDisabled()
    expect(within(card).getByRole('button', { name: 'Save' })).toBeDisabled()

    const vipRow = screen.getByText('vip').closest('div')
    if (!vipRow) throw new Error('Expected vip row')
    expect(within(vipRow).getByRole('button')).toBeDisabled()
  })

  it('enables PriorityQueueCard controls and Save when user has priority_queue:read and priority_queue:configure', async () => {
    mockApiResponses()
    const user = userEvent.setup()

    renderMonitorAdmin({
      priority_queue: { read: true, configure: true },
    })

    await screen.findByText('vip')
    await waitFor(() => {
      expect(screen.getByRole('combobox')).toHaveDisplayValue('Select group')
    })

    expect(screen.queryByText('Read only')).not.toBeInTheDocument()
    expect(screen.getByRole('switch')).not.toHaveAttribute(
      'aria-disabled',
      'true'
    )
    expect(
      screen.getByLabelText('Global concurrency (0 = unlimited)')
    ).toBeEnabled()
    expect(screen.getByLabelText('Default group concurrency')).toBeEnabled()
    expect(screen.getByLabelText('Default queue timeout (ms)')).toBeEnabled()

    const card = getCardContainer('Concurrency & priority')
    for (const input of within(card).getAllByRole('spinbutton')) {
      expect(input).toBeEnabled()
    }
    const groupSelect = within(card).getByRole('combobox')
    expect(groupSelect).toBeEnabled()
    expect(within(card).getByRole('button', { name: 'Save' })).toBeEnabled()

    const vipRow = screen.getByText('vip').closest('div')
    if (!vipRow) throw new Error('Expected vip row')
    expect(within(vipRow).getByRole('button')).toBeEnabled()

    await user.selectOptions(groupSelect, 'default')
    expect(
      within(card).getByRole('button', { name: 'Add group' })
    ).toBeEnabled()
  })
})
