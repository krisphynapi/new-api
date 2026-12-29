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
  createMemoryHistory,
  createRootRoute,
  createRouter,
  RouterProvider,
} from '@tanstack/react-router'
import {
  act,
  cleanup,
  render,
  renderHook,
  screen,
  waitFor,
} from '@testing-library/react'
import type { ReactNode } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { checkIsActive } from '@/components/layout/lib/url-utils'
import type { NavItem } from '@/components/layout/types'
import { invalidateModelPricing } from '@/features/model-pricing/api'
import {
  parseSidebarModulesAdmin,
  serializeSidebarModulesAdmin,
} from '@/features/system-settings/maintenance/config'
import {
  MODEL_PRICING_ISSUES_QUERY_KEY,
  type ModelPricingIssue,
} from '@/features/system-settings/models/pricing-issues'
import { api } from '@/lib/api'
import { ROLE } from '@/lib/roles'
import { useAuthStore } from '@/stores/auth-store'

import { useSidebarConfig } from '../use-sidebar-config'
import { useSidebarData } from '../use-sidebar-data'
import { useSidebarView } from '../use-sidebar-view'

beforeEach(() => {
  vi.stubGlobal('localStorage', {
    getItem: () => null,
    setItem: () => undefined,
    removeItem: () => undefined,
  })
})

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  useAuthStore.getState().auth.reset()
})

// spec 086：日志可能合并进「Logs」母项（logGroup 默认开启）。
// 该 helper 在合并时返回子项，在平铺（logGroup=false）时返回 general 分组全部项，
// 使断言只关心「Usage/Audit/Task Logs 的可见性与顺序」。
function logGroupChildren(
  groups: Array<{ id?: string; items: NavItemLike[] }>
): NavItemLike[] {
  const general = groups.find((group) => group.id === 'general')
  const logsParent = general?.items.find(
    (item) => item.id === 'logs' && Array.isArray(item.items)
  )
  if (logsParent && Array.isArray(logsParent.items)) {
    return logsParent.items as NavItemLike[]
  }
  return general?.items ?? []
}

type NavItemLike = {
  id?: string
  title: string
  url?: string
  items?: NavItemLike[]
}

function sidebarFor(
  admin?: object,
  user?: object,
  canConfigure = true,
  role = 1
) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  client.setQueryData(['status'], {
    SidebarModulesAdmin: admin ? JSON.stringify(admin) : '',
  })
  useAuthStore.getState().auth.setUser({
    id: 1,
    username: 'alice',
    role,
    permissions: { sidebar_settings: canConfigure },
    sidebar_modules: user ? JSON.stringify(user) : '',
  })
  function Wrapper(props: { children: ReactNode }) {
    return (
      <QueryClientProvider client={client}>
        {props.children}
      </QueryClientProvider>
    )
  }
  const result = renderHook(
    () => useSidebarConfig(useSidebarData().navGroups),
    { wrapper: Wrapper }
  )
  return result
}

describe('security sidebar visibility', () => {
  it('does not add a standalone QQ bindings entry after merging into Users', () => {
    const { result } = sidebarFor(
      {
        sections: [
          {
            id: 'admin',
            items: [
              {
                id: 'channels',
                title: 'Channels',
                url: '/channels',
                icon: 'Radio',
              },
            ],
          },
        ],
      },
      undefined,
      true,
      100
    )
    const admin = result.current.find((group) => group.id === 'admin')
    expect(admin?.items.map((item) => item.id)).not.toContain('qq-bindings')
  })

  it('old configurations show Security & Access immediately after Profile and keep API Keys', () => {
    const { result } = sidebarFor(
      { personal: { enabled: true, personal: true, topup: true } },
      { personal: { enabled: true, personal: true } }
    )
    expect(
      result.current
        .find((group) => group.id === 'personal')
        ?.items.map((item) => item.title)
    ).toEqual([
      // spec 340：野生猴子已移到「常规」分组，不再出现在「个人」里。
      'Wallet',
      'Profile',
      'Security & Access',
      'Questionnaires',
      'Resource Match',
    ])
    expect(
      result.current
        .flatMap((group) => group.items)
        .some((item) => item.title === 'API Keys')
    ).toBe(true)
  })
  it.each([
    [{ personal: { enabled: true, security: false } }, undefined],
    [{ personal: { enabled: false } }, { personal: { security: true } }],
    [undefined, { personal: { enabled: true, security: false } }],
    [undefined, { personal: { enabled: false } }],
  ])(
    'admin or user disablement hides Security & Access (%j, %j)',
    (admin, user) => {
      const { result } = sidebarFor(admin, user)
      expect(
        result.current
          .flatMap((group) => group.items)
          .some((item) => item.title === 'Security & Access')
      ).toBe(false)
    }
  )
  it('users without sidebar configuration permission retain the admin view', () => {
    const { result } = sidebarFor(
      undefined,
      { personal: { security: false } },
      false
    )
    expect(
      result.current
        .flatMap((group) => group.items)
        .some((item) => item.title === 'Security & Access')
    ).toBe(true)
  })
})

describe('audit log sidebar entry', () => {
  it('admin settings default Audit Logs to visible and preserve its independent toggle when saved', () => {
    const config = parseSidebarModulesAdmin(
      '{"console":{"enabled":true,"log":true}}'
    )
    expect(config.console.audit).toBe(true)
    config.console.audit = false
    const saved = parseSidebarModulesAdmin(serializeSidebarModulesAdmin(config))
    const { result } = sidebarFor(saved)
    // spec 086：日志合并进可展开「Logs」母项，可见性按子项独立过滤。
    const logChildren = logGroupChildren(result.current)
    expect(logChildren.map((item) => item.title)).not.toContain('Audit Logs')
    expect(logChildren.map((item) => item.title)).toContain('Usage Logs')
  })

  it('shows Audit Logs right after Usage Logs inside the merged Logs group', () => {
    const { result } = sidebarFor(
      { console: { enabled: true, log: true } },
      { console: { enabled: true, log: true } }
    )
    const children = logGroupChildren(result.current)
    const usageIndex = children.findIndex((item) => item.title === 'Usage Logs')
    expect(children[usageIndex + 1]).toMatchObject({
      title: 'Audit Logs',
      url: '/usage-logs/audit',
    })
    const selected = children.filter((item) =>
      checkIsActive('/usage-logs/audit', item as NavItem)
    )
    expect(selected.map((item) => item.title)).toEqual(['Audit Logs'])
  })

  it.each([
    [{ console: { enabled: true, audit: false } }, undefined],
    [{ console: { enabled: false } }, { console: { audit: true } }],
    [undefined, { console: { enabled: true, audit: false } }],
    [undefined, { console: { enabled: false } }],
  ])(
    'admin and personal visibility rules can hide Audit Logs (%j, %j)',
    (admin, user) => {
      const { result } = sidebarFor(admin, user)
      expect(
        result.current
          .flatMap((group) => group.items)
          .some((item) => item.title === 'Audit Logs')
      ).toBe(false)
    }
  )

  it('hiding Usage Logs does not hide the independently configured Audit Logs entry', () => {
    const { result } = sidebarFor({ console: { enabled: true, log: false } })
    const logChildren = logGroupChildren(result.current)
    expect(logChildren.map((item) => item.title)).not.toContain('Usage Logs')
    expect(logChildren.map((item) => item.title)).toContain('Audit Logs')
  })
})

describe('model pricing badge', () => {
  function issue(modelName: string, pluginKey: string): ModelPricingIssue {
    return {
      model_name: modelName,
      plugin_key: pluginKey,
      plugin_name: pluginKey,
      reason: 'unconfigured',
    }
  }

  /** Lists the sidebar entries of the current view that carry a badge. */
  function BadgedEntries() {
    const { navGroups } = useSidebarView()
    const entries = navGroups
      .flatMap((group) => group.items)
      .flatMap((item) => [item, ...(item.items ?? [])])
      .filter((item) => item.badge)
    return (
      <ul aria-label='Badged entries'>
        {entries.map((item) => (
          <li key={item.title}>{`${item.title}: ${item.badge}`}</li>
        ))}
      </ul>
    )
  }

  async function renderSidebar(
    path: string,
    role: number,
    issues: () => ModelPricingIssue[]
  ) {
    const get = vi.spyOn(api, 'get').mockImplementation(async (url) => ({
      data: {
        success: true,
        data: url === '/api/option/model_pricing/issues' ? issues() : {},
      },
    }))
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    })
    client.setQueryData(['status'], { SidebarModulesAdmin: '' })
    useAuthStore.getState().auth.setUser({ id: 1, username: 'root', role })
    const router = createRouter({
      routeTree: createRootRoute({ component: BadgedEntries }),
      history: createMemoryHistory({ initialEntries: [path] }),
    })
    await router.load()
    render(
      <QueryClientProvider client={client}>
        <RouterProvider router={router} />
      </QueryClientProvider>
    )
    return { client, get }
  }

  function badgedEntries() {
    return screen
      .getByRole('list', { name: 'Badged entries' })
      .querySelectorAll('li')
  }

  it('counts each task model once on the System Settings entry of the main sidebar', async () => {
    await renderSidebar('/dashboard/overview', ROLE.SUPER_ADMIN, () => [
      issue('kling-v3', 'kling'),
      issue('shared-video', 'alpha'),
      issue('shared-video', 'beta'),
    ])

    expect(await screen.findByText('System Settings: 2')).toBeInTheDocument()
    expect(badgedEntries()).toHaveLength(1)
  })

  it('inside System Settings shows the count on Billing & Payment and Model Pricing', async () => {
    await renderSidebar('/system-settings/site', ROLE.SUPER_ADMIN, () => [
      issue('kling-v3', 'kling'),
    ])

    expect(await screen.findByText('Model Pricing: 1')).toBeInTheDocument()
    expect(screen.getByText('Billing: 1')).toBeInTheDocument()
    expect(badgedEntries()).toHaveLength(2)
  })

  it('follows plugin changes and saved prices without a page reload', async () => {
    let issues = [issue('kling-v3', 'kling')]
    const { client } = await renderSidebar(
      '/dashboard/overview',
      ROLE.SUPER_ADMIN,
      () => issues
    )
    await screen.findByText('System Settings: 1')

    // A plugin action refreshes the count it may have changed.
    issues = [issue('kling-v3', 'kling'), issue('vidu-q3', 'vidu')]
    await act(() =>
      client.invalidateQueries({ queryKey: MODEL_PRICING_ISSUES_QUERY_KEY })
    )
    expect(await screen.findByText('System Settings: 2')).toBeInTheDocument()

    // Every pricing save runs this invalidation.
    issues = []
    await act(() => invalidateModelPricing(client))
    await waitFor(() => expect(badgedEntries()).toHaveLength(0))
  })

  it('never asks for the count below the super administrator role', async () => {
    const { get } = await renderSidebar(
      '/dashboard/overview',
      ROLE.ADMIN,
      () => [issue('kling-v3', 'kling')]
    )

    expect(
      await screen.findByRole('list', { name: 'Badged entries' })
    ).toBeInTheDocument()
    expect(get).not.toHaveBeenCalledWith('/api/option/model_pricing/issues')
    expect(badgedEntries()).toHaveLength(0)
  })
})

describe('admin sidebar fine-grained permissions', () => {
  async function renderAdminSidebarItems(
    adminPermissions: Record<string, Record<string, boolean>>,
    sidebarStructure?: object,
    initialUrl = '/dashboard/overview',
    systemSidebarStructure?: object,
    role: number = ROLE.ADMIN,
    sidebarModulesAdmin = ''
  ): Promise<string[]> {
    vi.spyOn(api, 'get').mockImplementation(async () => ({
      data: { success: true, data: {} },
    }))
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    })
    if (sidebarStructure) {
      client.setQueryData(['sidebar-structure'], sidebarStructure)
    }
    if (systemSidebarStructure) {
      client.setQueryData(
        ['sidebar-structure', 'system'],
        systemSidebarStructure
      )
    }
    client.setQueryData(['status'], {
      SidebarModulesAdmin: sidebarModulesAdmin,
      ...(sidebarStructure
        ? { SidebarStructure: JSON.stringify(sidebarStructure) }
        : {}),
      ...(systemSidebarStructure
        ? { SidebarStructureSystem: JSON.stringify(systemSidebarStructure) }
        : {}),
    })
    useAuthStore.getState().auth.setUser({
      id: 2,
      username: 'operator',
      role,
      permissions: { admin_permissions: adminPermissions },
    })

    let ids: string[] = []
    function Probe() {
      const { navGroups } = useSidebarView()
      const adminGroup = navGroups.find((group) => group.id === 'admin')
      const visibleItems: Array<{
        id?: string
        url?: string
        title?: string
        items?: Array<{ id?: string; url?: string; title?: string }>
      }> = initialUrl.startsWith('/system-settings')
        ? navGroups.flatMap((group) => group.items)
        : (adminGroup?.items ?? [])
      ids = visibleItems
        .flatMap((item) => [
          item.id ?? '',
          ...(item.items ?? []).map((child) => child.id ?? ''),
        ])
        .filter(Boolean)
      return (
        <>
          <div data-testid='admin-ids'>{ids.join(',')}</div>
          {visibleItems
            .flatMap((item) => item.items ?? [item])
            .map((item) => (
              <span
                key={item.id ?? item.url ?? item.title}
                data-testid='nav-url'
              >
                {item.url}
              </span>
            ))}
        </>
      )
    }

    const router = createRouter({
      routeTree: createRootRoute({ component: Probe }),
      history: createMemoryHistory({ initialEntries: [initialUrl] }),
    })
    await router.load()
    render(
      <QueryClientProvider client={client}>
        <RouterProvider router={router} />
      </QueryClientProvider>
    )
    await screen.findByTestId('admin-ids')
    return ids
  }

  it('restores the upstream accounts link for root without resetting a saved admin menu', async () => {
    const ids = await renderAdminSidebarItems(
      {},
      {
        sections: [
          {
            id: 'admin',
            items: [
              { id: 'channels', title: 'My channels', url: '/channels' },
              { id: 'models', title: 'My models', url: '/models/metadata' },
            ],
          },
        ],
      },
      undefined,
      undefined,
      ROLE.SUPER_ADMIN
    )
    expect(ids).toEqual([
      'channels',
      'upstream-accounts',
      'models',
      'request-processing',
    ])
    expect(
      screen.getAllByTestId('nav-url').map((item) => item.textContent)
    ).toContain('/upstream-accounts')
    expect(
      screen.getAllByTestId('nav-url').map((item) => item.textContent)
    ).toContain('/request-processing')
  })

  it('does not duplicate an upstream accounts link already nested under a custom menu', async () => {
    const ids = await renderAdminSidebarItems(
      {},
      {
        sections: [
          {
            id: 'admin',
            items: [
              {
                id: 'custom-channels',
                title: 'My channels',
                items: [
                  {
                    id: 'vendor-accounts',
                    title: 'My upstreams',
                    url: '/upstream-accounts/',
                  },
                ],
              },
            ],
          },
        ],
      },
      undefined,
      undefined,
      ROLE.SUPER_ADMIN
    )
    expect(ids).toEqual([
      'custom-channels',
      'vendor-accounts',
      'request-processing',
    ])
    expect(
      screen.getAllByTestId('nav-url').map((item) => item.textContent)
    ).toEqual(['/upstream-accounts/', '/request-processing'])
  })

  it('keeps a saved upstream accounts shortcut root-only even without a saved role', async () => {
    const ids = await renderAdminSidebarItems(
      { channel: { read: true } },
      {
        sections: [
          {
            id: 'admin',
            items: [
              { id: 'channels', title: 'Channels', url: '/channels' },
              {
                id: 'vendor-accounts',
                title: 'My upstreams',
                url: '/upstream-accounts?tab=accounts',
              },
            ],
          },
        ],
      }
    )
    expect(ids).toEqual(['channels'])
  })

  it('does not show the restored upstream accounts link when the channels module is disabled', async () => {
    const ids = await renderAdminSidebarItems(
      {},
      {
        sections: [
          {
            id: 'admin',
            items: [{ id: 'models', title: 'Models', url: '/models/metadata' }],
          },
        ],
      },
      undefined,
      undefined,
      ROLE.SUPER_ADMIN,
      JSON.stringify({ admin: { enabled: true, channel: false } })
    )
    expect(ids).toEqual(['models', 'request-processing'])
  })

  it('restores the request processing link only for admins with task_plugin:bind', async () => {
    const customStructure = {
      sections: [
        {
          id: 'admin',
          items: [
            { id: 'task-plugins', title: 'Plugins', url: '/task-plugins' },
            {
              id: 'system-settings',
              title: 'System Settings',
              url: '/system-settings/site',
            },
          ],
        },
      ],
    }
    const withBind = await renderAdminSidebarItems(
      {
        ops: { read: true },
        task_plugin: { bind: true },
        settings_site: { read: true },
      },
      customStructure
    )
    expect(withBind).toEqual([
      'task-plugins',
      'request-processing',
      'system-settings',
    ])

    cleanup()
    const withoutBind = await renderAdminSidebarItems(
      { ops: { read: true }, settings_site: { read: true } },
      customStructure
    )
    expect(withoutBind).toEqual(['task-plugins', 'system-settings'])
  })

  it.each([
    ['billing_order', 'order_read'],
    ['billing_recharge', 'recharge_read'],
    ['billing_refund', 'refund_read'],
    ['billing_plan', 'plan_read'],
    ['redemption', 'read'],
  ])(
    'shows Commerce & Payments when admin has %s:%s',
    async (resource, action) => {
      const ids = await renderAdminSidebarItems({
        [resource]: { [action]: true },
      })
      expect(ids).toContain('commerce')
    }
  )

  it('hides Commerce & Payments when admin lacks all commerce permissions including legacy billing:read', async () => {
    const ids = await renderAdminSidebarItems({
      billing: { read: true },
    })
    expect(ids).not.toContain('commerce')
  })

  it('shows Models without the removed status management entry when admin has model:read', async () => {
    const ids = await renderAdminSidebarItems({
      model: { read: true },
    })
    expect(ids).toContain('models')
    expect(ids).not.toContain('model-management')
    expect(ids).not.toContain('status-management')
  })

  it('does not show Models when admin only has priority_queue:read', async () => {
    const ids = await renderAdminSidebarItems({
      priority_queue: { read: true },
    })
    expect(ids).not.toContain('models')
    expect(ids).not.toContain('model-management')
    expect(ids).not.toContain('status-management')
  })

  it('hides Models and legacy status entries when admin only has ops:read', async () => {
    const ids = await renderAdminSidebarItems({
      ops: { read: true },
    })
    expect(ids).not.toContain('models')
    expect(ids).not.toContain('model-management')
    expect(ids).not.toContain('status-management')
    expect(ids).toContain('system-info')
    expect(ids).toContain('task-plugins')
  })

  it('shows Request processing only when admin has task_plugin:bind', async () => {
    const withBind = await renderAdminSidebarItems({
      task_plugin: { bind: true },
    })
    expect(withBind).toContain('request-processing')

    cleanup()
    const withOpsOnly = await renderAdminSidebarItems({
      ops: { read: true },
    })
    expect(withOpsOnly).not.toContain('request-processing')
  })

  it.each([
    'settings_site',
    'settings_content',
    'settings_policy',
    'settings_support',
    'settings_models',
    'settings_billing',
    'settings_operations',
  ])('shows System Settings when admin has %s:read', async (resource) => {
    const ids = await renderAdminSidebarItems({ [resource]: { read: true } })
    expect(ids).toContain('system-settings')
  })

  it('hides System Settings for legacy option grants and protected-only settings grants', async () => {
    const ids = await renderAdminSidebarItems({
      option: { read: true, write: true },
      settings_auth: { read: true, write: true },
      settings_security: { read: true, write: true },
    })
    expect(ids).not.toContain('system-settings')
  })

  it('links a content-only administrator directly to an allowed settings page', async () => {
    await renderAdminSidebarItems({ settings_content: { read: true } })
    expect(
      screen.getAllByTestId('nav-url').map((item) => item.textContent)
    ).toContain('/system-settings/content/dashboard')
  })

  it('filters custom settings links by their destination, including protected query-string links', async () => {
    await renderAdminSidebarItems(
      { settings_content: { read: true }, settings_billing: { read: true } },
      undefined,
      '/system-settings/content/dashboard',
      {
        sections: [
          {
            id: 'system-settings',
            items: [
              {
                id: 'custom-settings',
                title: 'Settings',
                items: [
                  {
                    id: 'faq',
                    title: 'FAQ',
                    url: '/system-settings/content/faq',
                  },
                  {
                    id: 'oauth',
                    title: 'OAuth',
                    url: '/system-settings/auth/oauth',
                  },
                  {
                    id: 'payment',
                    title: 'Payment',
                    url: '/system-settings/billing/payment?tab=keys',
                  },
                  {
                    id: 'worker',
                    title: 'Worker',
                    url: '/system-settings/operations/worker#config',
                  },
                ],
              },
            ],
          },
        ],
      }
    )
    expect(
      screen.getAllByTestId('nav-url').map((item) => item.textContent)
    ).toEqual(['/system-settings/content/faq'])
  })

  it('preserves requiredAnyPermission and requiredPermission across custom sidebar structure', async () => {
    const customStructure = {
      sections: [
        {
          id: 'admin',
          items: [
            {
              id: 'model-management',
              title: 'Models Ops',
              items: [
                {
                  id: 'status-management',
                  title: 'Status',
                  url: '/monitor-admin',
                },
              ],
            },
            {
              id: 'commerce',
              title: 'Store',
              url: '/commerce',
            },
            {
              id: 'request-processing',
              title: 'Pipelines',
              url: '/request-processing',
            },
          ],
        },
      ],
    }

    const withoutGrants = await renderAdminSidebarItems({}, customStructure)
    expect(withoutGrants).toEqual([])

    cleanup()
    const withGrants = await renderAdminSidebarItems(
      {
        priority_queue: { read: true },
        redemption: { read: true },
        task_plugin: { bind: true },
      },
      customStructure
    )
    expect(withGrants).toEqual([
      'model-management',
      'status-management',
      'commerce',
      'request-processing',
    ])
  })
})
