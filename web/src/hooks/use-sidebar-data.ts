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
import {
  Activity,
  Bike,
  Box,
  ClipboardList,
  ShoppingBag,
  FileText,
  Globe,
  FlaskConical,
  HeartPulse,
  Key,
  LayoutDashboard,
  ListChecks,
  Handshake,
  ListTodo,
  MessageSquare,
  PlugZap,
  Radio,
  ServerCog,
  Settings,
  ShieldCheck,
  User,
  Users,
  Wallet,
  Wheat,
  Store,
  Ticket,
  Workflow,
} from 'lucide-react'
import { useTranslation } from 'react-i18next'

import { normalizeHref } from '@/components/layout/lib/url-utils'
import type {
  NavLink,
  SidebarBadges,
  SidebarData,
} from '@/components/layout/types'
import { applySidebarStructure } from '@/features/sidebar-customization/structure'
import { useSidebarStructure } from '@/features/sidebar-customization/use-sidebar-structure'
import { useStatus } from '@/hooks/use-status'
import { ROLE } from '@/lib/roles'

const UPSTREAM_ACCOUNTS_URL = '/upstream-accounts'
const REQUEST_PROCESSING_URL = '/request-processing'

function isUpstreamAccountsLink(item: { url?: unknown }): boolean {
  return (
    typeof item.url === 'string' &&
    normalizeHref(item.url.split('#')[0]) === UPSTREAM_ACCOUNTS_URL
  )
}

function isRequestProcessingLink(item: {
  id?: unknown
  url?: unknown
}): boolean {
  return (
    item.id === 'request-processing' ||
    (typeof item.url === 'string' &&
      normalizeHref(item.url.split('#')[0]) === REQUEST_PROCESSING_URL)
  )
}

/**
 * Root navigation groups for the application sidebar.
 *
 * These are shown when the URL does not match any nested sidebar view
 * registered in `layout/lib/sidebar-view-registry.ts`.
 */
export function useSidebarData(badges: SidebarBadges = {}): SidebarData {
  const { t } = useTranslation()
  const { status } = useStatus()

  // spec 086：是否把「使用/审查/任务」日志合并为可展开的「日志」父级，
  // 由系统设置 SidebarModulesAdmin.console.logGroup 控制（默认合并）。
  const sidebarModules = status?.SidebarModulesAdmin as
    | Record<string, Record<string, boolean>>
    | undefined
  const logGroupEnabled = sidebarModules?.console?.logGroup !== false

  // 三条日志子项（合并父级与平铺两种形态共用）。
  const logItems: SidebarData['navGroups'][number]['items'][number]['items'] = [
    {
      id: 'usage-logs',
      title: t('Usage Logs'),
      url: '/usage-logs/common',
      icon: FileText,
    },
    {
      id: 'audit-logs',
      title: t('Audit Logs'),
      url: '/usage-logs/audit',
      icon: ClipboardList,
    },
    {
      id: 'task-logs',
      title: t('Task Logs'),
      url: '/usage-logs/task',
      activeUrls: ['/usage-logs/drawing'],
      configUrls: ['/usage-logs/drawing', '/usage-logs/task'],
      icon: ListTodo,
    },
  ]

  // spec 086：侧边栏导航项（按用户要求排序）。
  const logNavItems = logGroupEnabled
    ? [
        // 合并为可展开的「日志」父级
        {
          id: 'logs',
          title: t('Logs'),
          icon: FileText,
          items: logItems,
        },
      ]
    : // 不合并，平铺三条日志项
      logItems

  // spec 182：管理员自定义的侧边栏结构（母项/子项/图标/顺序）覆盖同名分组。
  const customStructure = useSidebarStructure()
  const upstreamAccounts: NavLink = {
    id: 'upstream-accounts',
    title: t('Upstream Accounts'),
    url: UPSTREAM_ACCOUNTS_URL,
    icon: Globe,
    requiredRole: ROLE.SUPER_ADMIN,
  }
  const requestProcessing: NavLink = {
    id: 'request-processing',
    title: t('Request processing'),
    url: REQUEST_PROCESSING_URL,
    icon: Workflow,
    requiredPermission: { resource: 'task_plugin', action: 'bind' },
  }

  const navGroups: SidebarData['navGroups'] = [
    {
      id: 'chat',
      title: t('Chat'),
      items: [
        {
          id: 'playground',
          title: t('Playground'),
          url: '/playground',
          icon: FlaskConical,
        },
        {
          id: 'chat',
          title: t('Chat'),
          icon: MessageSquare,
          type: 'chat-presets',
        },
      ],
    },
    {
      id: 'general',
      title: t('General'),
      items: [
        {
          id: 'overview',
          title: t('Overview'),
          url: '/dashboard/overview',
          icon: Activity,
        },
        {
          id: 'dashboard',
          title: t('Model Call Analytics'),
          url: '/dashboard/models',
          icon: LayoutDashboard,
        },
        {
          // 单页入口直接平铺，不再套一层只有单个子项的父菜单。
          id: 'model-status',
          title: t('Model Status'),
          url: '/model-monitor',
          icon: HeartPulse,
        },
        {
          // 智商测试：自行车测试 + 指纹测试。
          id: 'fingerprint',
          title: t('IQ Test'),
          url: '/fingerprint',
          icon: Bike,
        },
        {
          id: 'keys',
          title: t('API Keys'),
          url: '/keys',
          icon: Key,
        },
        {
          // Market：站内卡密市场。管理员挂商品（图文详情、多图、可上传素材），
          // 用户用站内额度购买，付款成功即自动发货；发货内容与订单明细均在服务端加密。
          id: 'market',
          title: t('Market'),
          url: '/market',
          icon: Store,
        },
        {
          // Rice「大白饭」：邀请领免费额度（每日额度 + 永久邀请额度）。
          id: 'rice',
          title: t('Rice'),
          url: '/rice',
          icon: Wheat,
        },
        {
          // 并发日卡：按并发档位购买，有效期内专属分组不限 token，仅限制同时请求数。
          id: 'concurrency-pass',
          title: t('Concurrency Day Pass'),
          url: '/concurrency-pass',
          icon: Ticket,
        },
        ...logNavItems,
      ],
    },
    {
      id: 'personal',
      title: t('Personal'),
      items: [
        {
          id: 'wallet',
          title: t('Wallet'),
          url: '/wallet',
          icon: Wallet,
        },
        {
          id: 'profile',
          title: t('Profile'),
          url: '/profile',
          icon: User,
        },
        {
          id: 'security',
          title: t('Security & Access'),
          url: '/security',
          icon: ShieldCheck,
        },
        {
          // spec 251：问卷调查（用户填写，管理员可管理）。
          id: 'questionnaires',
          title: t('Questionnaires'),
          url: '/questionnaires',
          icon: ListChecks,
        },
        {
          // 资源对接：位于问卷调查下一项，用户提交上下游/路人资源信息。
          id: 'resource-match',
          title: t('Resource Match'),
          url: '/resource-match',
          icon: Handshake,
        },
      ],
    },
    {
      id: 'admin',
      title: t('Admin'),
      items: [
        {
          id: 'channels',
          title: t('Channels'),
          url: '/channels',
          icon: Radio,
          requiredPermission: { resource: 'channel', action: 'read' },
        },
        upstreamAccounts,
        {
          id: 'models',
          title: t('Models'),
          url: '/models/metadata',
          icon: Box,
          requiredPermission: { resource: 'model', action: 'read' },
        },
        {
          // 三合一：用户列表 / 用户统计 / 风控中心 在同一页的标签里
          id: 'user-center',
          title: t('Users & Risk'),
          url: '/users',
          icon: Users,
          requiredPermission: { resource: 'user', action: 'read' },
        },
        {
          // spec 289：兑换码 / 订阅套餐 / 订单流水合并为「商品与支付」单页。
          id: 'commerce',
          title: t('Commerce & Payments'),
          url: '/commerce',
          icon: ShoppingBag,
          requiredAnyPermission: [
            { resource: 'billing_order', action: 'order_read' },
            { resource: 'billing_recharge', action: 'recharge_read' },
            { resource: 'billing_refund', action: 'refund_read' },
            { resource: 'billing_plan', action: 'plan_read' },
            { resource: 'redemption', action: 'read' },
          ],
        },
        {
          id: 'system-info',
          title: t('System Info'),
          url: '/system-info',
          icon: ServerCog,
          requiredPermission: { resource: 'ops', action: 'read' },
        },
        {
          id: 'task-plugins',
          title: t('Plugins'),
          url: '/task-plugins',
          icon: PlugZap,
          requiredPermission: { resource: 'ops', action: 'read' },
        },
        requestProcessing,
        {
          id: 'system-settings',
          title: t('System Settings'),
          url: '/system-settings',
          activeUrls: ['/system-settings'],
          icon: Settings,
          requiredAnyPermission: [
            { resource: 'settings_site', action: 'read' },
            { resource: 'settings_content', action: 'read' },
            { resource: 'settings_policy', action: 'read' },
            { resource: 'settings_support', action: 'read' },
            { resource: 'settings_models', action: 'read' },
            { resource: 'settings_billing', action: 'read' },
            { resource: 'settings_operations', action: 'read' },
          ],
          badge: badges.modelPricing,
        },
      ],
    },
  ]

  const structuredGroups = applySidebarStructure(
    navGroups,
    customStructure,
    (key) => t(key)
  )
  const hasUpstreamAccounts = structuredGroups.some((group) =>
    group.items.some(
      (item) =>
        isUpstreamAccountsLink(item) || item.items?.some(isUpstreamAccountsLink)
    )
  )
  const adminGroup = structuredGroups.find((group) => group.id === 'admin')
  const hasRequestProcessing =
    adminGroup?.items.some(
      (item) =>
        isRequestProcessingLink(item) ||
        item.items?.some(isRequestProcessingLink)
    ) ?? false
  const protectBuiltinLink = <
    T extends {
      id?: unknown
      url?: unknown
      requiredRole?: number
      requiredPermission?: { resource: string; action: string }
    },
  >(
    item: T
  ): T => {
    if (isUpstreamAccountsLink(item)) {
      return {
        ...item,
        requiredRole: Math.max(item.requiredRole ?? 0, ROLE.SUPER_ADMIN),
        configUrls: [UPSTREAM_ACCOUNTS_URL],
      }
    }
    if (isRequestProcessingLink(item)) {
      return {
        ...item,
        requiredPermission: requestProcessing.requiredPermission,
      }
    }
    return item
  }

  return {
    navGroups: structuredGroups.map((group) => {
      const items = group.items.map((item) =>
        item.items
          ? { ...item, items: item.items.map(protectBuiltinLink) }
          : protectBuiltinLink(item)
      )
      // Older saved admin menus replace the whole group and omit this entry.
      if (group.id === 'admin' && !hasUpstreamAccounts) {
        const channelsIndex = items.findIndex(
          (item) => item.url === '/channels'
        )
        items.splice(
          channelsIndex === -1 ? items.length : channelsIndex + 1,
          0,
          upstreamAccounts
        )
      }
      // An admin menu saved before request processing existed has no entry for it.
      if (group.id === 'admin' && !hasRequestProcessing) {
        const pluginsIndex = items.findIndex(
          (item) => item.url === '/task-plugins'
        )
        const settingsIndex = items.findIndex(
          (item) => item.id === 'system-settings'
        )
        let insertAt = items.length
        if (pluginsIndex !== -1) {
          insertAt = pluginsIndex + 1
        } else if (settingsIndex !== -1) {
          insertAt = settingsIndex
        }
        items.splice(insertAt, 0, requestProcessing)
      }
      return { ...group, items }
    }),
  }
}
