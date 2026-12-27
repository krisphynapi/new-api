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
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, test, vi } from 'vitest'

import type { ApiKey } from '../../types'

const { createInstance } = await import('i18next')
const { I18nextProvider, initReactI18next } = await import('react-i18next')
const { QueryClient, QueryClientProvider } =
  await import('@tanstack/react-query')
const { api } = await import('@/lib/api')
const { TooltipProvider } = await import('@/components/ui/tooltip')
const { ApiKeysProvider } = await import('../api-keys-provider')
const { ApiKeysMutateDrawer } = await import('../api-keys-mutate-drawer')

const i18n = createInstance()
await i18n.use(initReactI18next).init({
  lng: 'en',
  resources: { en: { translation: {} } },
})

type ApiMethod = (url: string, data?: unknown) => Promise<{ data: unknown }>
type MockableApi = {
  get: ApiMethod
  post: ApiMethod
}
type RenderedDrawer = {
  queryClient: InstanceType<typeof QueryClient>
}

const apiClient = api as unknown as MockableApi
const originalGet = apiClient.get
const originalPost = apiClient.post
let renderedDrawer: RenderedDrawer | null = null

function installApiFixtures(createdPayloads: Array<Record<string, unknown>>) {
  apiClient.get = async (url) => {
    switch (url) {
      case '/api/status':
        return { data: { data: { default_use_auto_group: true } } }
      case '/api/user/models':
        return { data: { success: true, data: [] } }
      case '/api/user/self/groups':
        return {
          data: {
            success: true,
            data: {
              auto: { desc: 'Automatic routing', ratio: 'auto' },
              default: { desc: 'Standard access', ratio: 1 },
              vip: { desc: 'Priority access', ratio: 2 },
            },
          },
        }
      case '/api/token/auto-groups':
        return {
          data: {
            success: true,
            data: { groups: ['vip', 'default'], max_count: 3 },
          },
        }
      default:
        throw new Error(`Unexpected GET ${url}`)
    }
  }
  apiClient.post = async (url, data) => {
    expect(url).toBe('/api/token/')
    expect(data && typeof data === 'object').toBeTruthy()
    createdPayloads.push(data as Record<string, unknown>)
    return { data: { success: true, data: {} } }
  }
}

async function renderCreateDrawer(
  apiInfo: Array<{
    url: string
    route: string
    description: string
    color: string
  }> = []
): Promise<void> {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  const freshAt = Date.now() + 60_000
  queryClient.setQueryData(
    ['status'],
    { default_use_auto_group: true, api_info: apiInfo },
    { updatedAt: freshAt }
  )
  queryClient.setQueryData(
    ['user-models'],
    { success: true, data: [] },
    { updatedAt: freshAt }
  )
  queryClient.setQueryData(
    ['user-groups'],
    {
      success: true,
      data: {
        auto: { desc: 'Automatic routing', ratio: 'auto' },
        default: { desc: 'Standard access', ratio: 1 },
        vip: { desc: 'Priority access', ratio: 2 },
      },
    },
    { updatedAt: freshAt }
  )
  queryClient.setQueryData(
    ['token-auto-groups'],
    {
      success: true,
      data: { groups: ['vip', 'default'], max_count: 3 },
    },
    { updatedAt: freshAt }
  )
  renderedDrawer = { queryClient }

  render(
    <QueryClientProvider client={queryClient}>
      <I18nextProvider i18n={i18n}>
        <ApiKeysProvider>
          <TooltipProvider>
            <ApiKeysMutateDrawer open onOpenChange={() => undefined} />
          </TooltipProvider>
        </ApiKeysProvider>
      </I18nextProvider>
    </QueryClientProvider>
  )
  await waitFor(
    () => {
      const saveButton = findButton('Save changes', false)
      expect(saveButton).toBeEnabled()
    },
    { timeout: 1500 }
  )
}

function findButton(text: string, required: true): HTMLButtonElement
function findButton(text: string, required: false): HTMLButtonElement | null
function findButton(text: string, required = true): HTMLButtonElement | null {
  const button = screen
    .queryAllByRole<HTMLButtonElement>('button')
    .find((candidate) => candidate.textContent?.includes(text))
  if (required && !button) {
    throw new Error(`Expected button containing "${text}"`)
  }
  return button ?? null
}

function getControlByLabel(labelText: 'Groups'): HTMLElement
function getControlByLabel(labelText: string): HTMLInputElement
function getControlByLabel(labelText: string): HTMLElement {
  const label = [...document.querySelectorAll<HTMLLabelElement>('label')].find(
    (candidate) => candidate.textContent?.trim() === labelText
  )
  if (!label) {
    throw new Error(`Expected label "${labelText}"`)
  }

  const control =
    label.control ??
    label
      .closest('[data-slot="form-item"]')
      ?.querySelector<HTMLElement>(
        '[data-slot="form-control"], input, textarea, button[role="combobox"], [role="group"]'
      )
  if (!control) {
    throw new Error(`Expected control for label "${labelText}"`)
  }
  return control
}

function changeInput(input: HTMLInputElement, value: string): void {
  fireEvent.input(input, { target: { value } })
}

afterEach(() => {
  apiClient.get = originalGet
  apiClient.post = originalPost
  localStorage.clear()
  if (renderedDrawer) {
    renderedDrawer.queryClient.clear()
    renderedDrawer = null
  }
})

test('copies the selected API address without submitting the key form', async () => {
  const createdPayloads: Array<Record<string, unknown>> = []
  installApiFixtures(createdPayloads)
  await renderCreateDrawer([
    {
      url: 'https://api.example.com/v1',
      route: 'Direct',
      description: '',
      color: 'blue',
    },
    {
      url: 'https://edge.example.com/v1',
      route: 'CF 边缘节点',
      description: '',
      color: 'orange',
    },
  ])

  const user = userEvent.setup()
  const picker = screen.getByRole('combobox', { name: 'API Addresses' })
  expect(picker).toHaveTextContent('Direct')
  await user.click(picker)
  await user.click(await screen.findByRole('option', { name: 'CF 边缘节点' }))
  expect(picker).toHaveTextContent('CF 边缘节点')
  expect(screen.getByText('https://edge.example.com/v1')).toBeVisible()
  await user.click(screen.getByRole('button', { name: 'Copy API URL' }))
  expect(await navigator.clipboard.readText()).toBe(
    'https://edge.example.com/v1'
  )
  expect(createdPayloads).toEqual([])
})

describe('API keys mutate drawer multi-group selection', () => {
  async function pickGroupOption(label: string) {
    const user = userEvent.setup()
    await waitFor(() => {
      expect(screen.getAllByRole('option').length).toBeGreaterThan(0)
    })
    const option = screen
      .getAllByRole('option')
      .find((candidate) => candidate.textContent?.includes(label))
    if (!option) {
      throw new Error(`Expected option containing "${label}"`)
    }
    await user.click(option)
    // 关闭下拉浮层，避免背景内容被 aria-hidden 后按钮查询不到
    await user.keyboard('{Escape}')
  }

  test('sends an ordered auto group list when several groups are selected', async () => {
    const createdPayloads: Array<Record<string, unknown>> = []
    installApiFixtures(createdPayloads)
    await renderCreateDrawer()

    const input = document.querySelector<HTMLInputElement>(
      '[data-slot="combobox-chip-input"]'
    )
    if (!input) {
      throw new Error('Expected groups combobox input')
    }
    const user = userEvent.setup()
    await user.click(input)
    await pickGroupOption('Priority access')

    await user.click(input)
    await pickGroupOption('Standard access')

    const crossGroupRetry = screen.getByRole('switch', {
      name: 'Cross-group retry',
    })
    const riceWalletFallback = screen.getByRole('switch', {
      name: 'Allow wallet billing after Rice retries',
    })
    await user.click(crossGroupRetry)
    await user.click(riceWalletFallback)

    expect(document.body.textContent?.includes('Fallback order (2 / 3)')).toBe(
      true
    )

    changeInput(getControlByLabel('Name'), 'multi')
    fireEvent.click(findButton('Save changes', true))
    await waitFor(() => expect(createdPayloads).toHaveLength(1))

    expect(createdPayloads[0]?.group).toBe('auto')
    expect(createdPayloads[0]?.auto_groups).toEqual(['vip', 'default'])
    expect(createdPayloads[0]?.cross_group_retry).toBe(false)
    expect(createdPayloads[0]?.allow_rice_fallback).toBe(true)
  })

  test('keeps a single group token on the plain group field', async () => {
    const createdPayloads: Array<Record<string, unknown>> = []
    installApiFixtures(createdPayloads)
    await renderCreateDrawer()

    const input = document.querySelector<HTMLInputElement>(
      '[data-slot="combobox-chip-input"]'
    )
    if (!input) {
      throw new Error('Expected groups combobox input')
    }
    const user = userEvent.setup()
    await user.click(input)
    await pickGroupOption('Standard access')

    changeInput(getControlByLabel('Name'), 'single')
    fireEvent.click(findButton('Save changes', true))
    await waitFor(() => expect(createdPayloads).toHaveLength(1))

    expect(createdPayloads[0]?.group).toBe('default')
    expect(createdPayloads[0]?.auto_groups).toEqual([])
    expect(createdPayloads[0]?.cross_group_retry).toBe(false)
  })
})

describe('API key expiry across editing sessions', () => {
  test.each(['close', 'save'] as const)(
    'keeps an uncached key non-expiring after %s of a key with an expiry',
    async (finish) => {
      installApiFixtures([])
      const first: ApiKey = {
        id: 1,
        name: 'expiring',
        key: '',
        status: 1,
        remain_quota: 0,
        used_quota: 0,
        unlimited_quota: true,
        expired_time: 2000000000,
        created_time: 1,
        accessed_time: 0,
        group: 'default',
        auto_groups: [],
        cross_group_retry: false,
        allow_rice_fallback: false,
        model_limits_enabled: false,
        model_limits: '',
        allow_ips: '',
        allow_user_quota_query: true,
        protocol_conversion: null,
      }
      const second = { ...first, id: 2, name: 'non-expiring', expired_time: -1 }
      let resolveDetail!: (value: { data: unknown }) => void
      const detail = new Promise<{ data: unknown }>((resolve) => {
        resolveDetail = resolve
      })
      const getFixture = apiClient.get
      const get = vi.spyOn(apiClient, 'get').mockImplementation((url) => {
        if (url === '/api/token/1') {
          return Promise.resolve({ data: { success: true, data: first } })
        }
        if (url === '/api/token/2') return detail
        return getFixture(url)
      })
      const put = vi
        .spyOn(api, 'put')
        .mockResolvedValue({ data: { success: true } })
      const queryClient = new QueryClient({
        defaultOptions: { queries: { retry: false } },
      })
      renderedDrawer = { queryClient }
      const close = vi.fn()
      const tree = (currentRow: ApiKey, open: boolean) => (
        <QueryClientProvider client={queryClient}>
          <I18nextProvider i18n={i18n}>
            <ApiKeysProvider>
              <ApiKeysMutateDrawer
                open={open}
                currentRow={currentRow}
                onOpenChange={close}
              />
            </ApiKeysProvider>
          </I18nextProvider>
        </QueryClientProvider>
      )
      const view = render(tree(first, true))
      await waitFor(() =>
        expect(findButton('Save changes', true)).toBeEnabled()
      )
      await waitFor(() => expect(screen.getByLabelText('Time')).toBeEnabled())

      if (finish === 'save') {
        fireEvent.click(findButton('Save changes', true))
        await waitFor(() => expect(put).toHaveBeenCalled())
        expect(put.mock.calls[0][1]).toMatchObject({
          id: 1,
          expired_time: 2000000000,
        })
      } else {
        fireEvent.click(screen.getAllByRole('button', { name: 'Close' })[0])
      }
      await waitFor(() => expect(close.mock.calls[0]?.[0]).toBe(false))
      view.rerender(tree(first, false))
      await waitFor(() =>
        expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
      )
      view.rerender(tree(second, true))
      await waitFor(() => expect(get).toHaveBeenCalledWith('/api/token/2'))
      expect(findButton('Save changes', true)).toBeDisabled()
      await act(async () =>
        resolveDetail({ data: { success: true, data: second } })
      )
      await waitFor(() =>
        expect(findButton('Save changes', true)).toBeEnabled()
      )
      expect(
        screen.getByRole('button', { name: 'Never expires' })
      ).toBeVisible()
      expect(screen.getByLabelText('Time')).toBeDisabled()
      fireEvent.click(findButton('Save changes', true))
      await waitFor(() =>
        expect(put).toHaveBeenLastCalledWith(
          '/api/token/',
          expect.objectContaining({ id: 2, expired_time: -1 })
        )
      )
    }
  )

  test.each(['Never', 'Clear'])(
    'submits a non-expiring key when its date is cleared with %s',
    async (action) => {
      const payloads: Array<Record<string, unknown>> = []
      installApiFixtures(payloads)
      await renderCreateDrawer()
      changeInput(getControlByLabel('Name'), 'no-expiry')
      fireEvent.click(screen.getByRole('button', { name: '1 Month' }))
      expect(screen.getByLabelText('Time')).toBeEnabled()
      fireEvent.click(screen.getByRole('button', { name: action }))
      expect(
        screen.getByRole('button', { name: 'Never expires' })
      ).toBeVisible()
      expect(screen.getByLabelText('Time')).toBeDisabled()
      fireEvent.click(findButton('Save changes', true))
      await waitFor(() => expect(payloads).toHaveLength(1))
      expect(payloads[0]?.expired_time).toBe(-1)
    }
  )
})

describe('API keys mutate drawer user quota query switch', () => {
  test('sends false for a new key after the switch, which starts on, is turned off', async () => {
    const createdPayloads: Array<Record<string, unknown>> = []
    installApiFixtures(createdPayloads)
    await renderCreateDrawer()

    fireEvent.click(findButton('Advanced Settings', true))
    const quotaQuerySwitch = await screen.findByRole('switch', {
      name: 'Allow querying user quota',
    })
    expect(quotaQuerySwitch).toBeChecked()
    fireEvent.click(quotaQuerySwitch)
    expect(quotaQuerySwitch).not.toBeChecked()

    changeInput(getControlByLabel('Name'), 'no-user-quota')
    fireEvent.click(findButton('Save changes', true))
    await waitFor(() => expect(createdPayloads).toHaveLength(1))
    expect(createdPayloads[0]?.allow_user_quota_query).toBe(false)
  })
})

describe('API keys mutate drawer protocol conversion', () => {
  test('shows protocol conversion and cache recommendation before advanced settings are expanded', async () => {
    const createdPayloads: Array<Record<string, unknown>> = []
    installApiFixtures(createdPayloads)
    await renderCreateDrawer()

    expect(screen.getByText('Protocol Conversion')).toBeVisible()
    expect(screen.getByText('Recommended configuration')).toBeVisible()
    expect(
      screen.getByText(
        'Recommended: convert GPT requests to Responses and Claude requests to Messages. A unified protocol can significantly improve prompt cache hit rates.'
      )
    ).toBeVisible()
    expect(
      screen.getByText('Advanced Settings').closest('button')
    ).toHaveAttribute('aria-expanded', 'false')
    expect(screen.getByText('Source protocol')).toBeVisible()
    expect(screen.getByText('Target protocol')).toBeVisible()
  })
})

describe('API keys mutate drawer monitor settings', () => {
  test('starts collapsed and saves the preset without enabling monitoring', async () => {
    const createdPayloads: Array<Record<string, unknown>> = []
    installApiFixtures(createdPayloads)
    await renderCreateDrawer()

    const disclosure = screen.getByRole('button', {
      name: 'Auto-disable monitoring',
    })
    expect(disclosure).toHaveAttribute('aria-expanded', 'false')
    expect(
      screen.queryByRole('switch', { name: 'Cache hit-rate monitoring' })
    ).not.toBeInTheDocument()
    changeInput(getControlByLabel('Name'), 'monitor-off')
    fireEvent.click(findButton('Save changes', true))
    await waitFor(() => expect(createdPayloads).toHaveLength(1))
    expect(createdPayloads[0]?.monitor_config).toMatchObject({
      enabled: false,
      billing_enabled: false,
      cache_enabled: false,
      cache_consecutive_low: 5,
      cache_hit_threshold_percent: 65,
    })
  })

  test('opens via keyboard and enables the 65% and five-request preset', async () => {
    const createdPayloads: Array<Record<string, unknown>> = []
    installApiFixtures(createdPayloads)
    const user = userEvent.setup()
    await renderCreateDrawer()

    const disclosure = screen.getByRole('button', {
      name: 'Auto-disable monitoring',
    })
    disclosure.focus()
    await user.keyboard('{Enter}')
    expect(disclosure).toHaveAttribute('aria-expanded', 'true')
    const cacheSwitch = screen.getByRole('switch', {
      name: 'Cache hit-rate monitoring',
    })
    expect(cacheSwitch).not.toBeChecked()
    expect(
      screen.getByRole('switch', { name: 'Abnormal billing monitoring' })
    ).not.toBeChecked()
    expect(getControlByLabel('Cache hit-rate threshold (%)')).toHaveValue(65)
    expect(getControlByLabel('Consecutive low-hit requests')).toHaveValue(5)

    await user.click(cacheSwitch)
    changeInput(getControlByLabel('Name'), 'monitor-with-defaults')
    fireEvent.click(findButton('Save changes', true))
    await waitFor(() => expect(createdPayloads).toHaveLength(1))
    expect(createdPayloads[0]?.monitor_config).toMatchObject({
      enabled: true,
      billing_enabled: false,
      cache_enabled: true,
      cache_consecutive_low: 5,
      cache_hit_threshold_percent: 65,
    })
  })

  test('submits enabled monitor thresholds with the formatted config', async () => {
    const createdPayloads: Array<Record<string, unknown>> = []
    installApiFixtures(createdPayloads)
    await renderCreateDrawer()
    fireEvent.click(
      screen.getByRole('button', { name: 'Auto-disable monitoring' })
    )

    fireEvent.click(
      screen.getByRole('switch', { name: 'Abnormal billing monitoring' })
    )
    fireEvent.click(
      screen.getByRole('switch', { name: 'Cache hit-rate monitoring' })
    )
    changeInput(getControlByLabel('Recent requests (n)'), '20')
    changeInput(getControlByLabel('Single-charge threshold (USD)'), '2.25')
    changeInput(getControlByLabel('Consecutive low-hit requests'), '3')
    changeInput(getControlByLabel('Cache hit-rate threshold (%)'), '40')

    changeInput(getControlByLabel('Name'), 'monitored')
    fireEvent.click(findButton('Save changes', true))
    await waitFor(() => expect(createdPayloads).toHaveLength(1))
    expect(createdPayloads[0]?.monitor_config).toEqual({
      enabled: true,
      billing_enabled: true,
      billing_window_n: 20,
      billing_max_high: 4,
      billing_threshold_usd: 2.25,
      cache_enabled: true,
      cache_window_n: 10,
      cache_consecutive_low: 3,
      cache_max_low: 4,
      cache_hit_threshold_percent: 40,
    })
  })

  test('shows rolling-window settings only when the consecutive count is zero', async () => {
    const createdPayloads: Array<Record<string, unknown>> = []
    installApiFixtures(createdPayloads)
    await renderCreateDrawer()
    fireEvent.click(
      screen.getByRole('button', { name: 'Auto-disable monitoring' })
    )

    fireEvent.click(
      screen.getByRole('switch', { name: 'Cache hit-rate monitoring' })
    )
    expect(screen.queryByText('Cache requests (n)')).not.toBeInTheDocument()
    changeInput(getControlByLabel('Consecutive low-hit requests'), '0')
    changeInput(getControlByLabel('Cache requests (n)'), '12')
    changeInput(getControlByLabel('Name'), 'rolling-window')
    fireEvent.click(findButton('Save changes', true))

    await waitFor(() => expect(createdPayloads).toHaveLength(1))
    expect(createdPayloads[0]?.monitor_config).toMatchObject({
      billing_enabled: false,
      cache_enabled: true,
      cache_consecutive_low: 0,
      cache_window_n: 12,
    })
  })

  test('enabling only billing monitoring keeps cache monitoring off', async () => {
    const createdPayloads: Array<Record<string, unknown>> = []
    installApiFixtures(createdPayloads)
    await renderCreateDrawer()
    fireEvent.click(
      screen.getByRole('button', { name: 'Auto-disable monitoring' })
    )

    fireEvent.click(
      screen.getByRole('switch', { name: 'Abnormal billing monitoring' })
    )
    changeInput(getControlByLabel('Name'), 'billing-only')
    fireEvent.click(findButton('Save changes', true))
    await waitFor(() => expect(createdPayloads).toHaveLength(1))
    expect(createdPayloads[0]?.monitor_config).toMatchObject({
      enabled: true,
      billing_enabled: true,
      cache_enabled: false,
    })
  })
})
