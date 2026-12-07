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
import type { TFunction } from 'i18next'
import {
  Box,
  Route,
  CreditCard,
  Layout,
  Settings,
  Shield,
  ShieldAlert,
  Wrench,
  LifeBuoy,
} from 'lucide-react'

import { getAuthSectionNavItems } from '@/features/system-settings/auth/section-registry.constants'
import { getBillingSectionNavItemsByIds } from '@/features/system-settings/billing/section-registry.constants'
import { getContentSectionNavItems } from '@/features/system-settings/content/section-registry.constants'
import { getModelsSectionNavItems } from '@/features/system-settings/models/section-registry.constants'
import { getOperationsSectionNavItems } from '@/features/system-settings/operations/section-registry.constants'
import { getPolicySectionNavItems } from '@/features/system-settings/request-policies/section-registry.constants'
import { getSecuritySectionNavItems } from '@/features/system-settings/security/section-registry.constants'
import { getSiteSectionNavItems } from '@/features/system-settings/site/section-registry.constants'
import { getSupportSectionNavItems } from '@/features/system-settings/support/section-registry.constants'

import type { NavGroup, SidebarBadges, SidebarView } from '../types'

/** 「计费」母项下的子页（定价与额度）。 */
const BILLING_GROUP_IDS = [
  'quota',
  'currency',
  'model-pricing',
  'group-pricing',
] as const

/** 「支付」母项下的子页（支付渠道、签到、赞助）。 */
const PAYMENT_GROUP_IDS = ['payment', 'sponsor'] as const

/**
 * Sidebar nav groups for the System Settings nested view.
 *
 * Kept as a single group because the workspace title in the sidebar
 * header already provides top-level context — the inner group label
 * scopes the items as "administration" actions.
 */
function getSystemSettingsNavGroups(
  t: TFunction,
  badges: SidebarBadges
): NavGroup[] {
  return [
    {
      id: 'system-administration',
      title: t('System Administration'),
      items: [
        {
          title: t('Site & Branding'),
          icon: Settings,
          items: getSiteSectionNavItems(t),
        },
        {
          title: t('Authentication'),
          icon: Shield,
          items: getAuthSectionNavItems(t),
        },
        {
          // spec 192：原「计费与支付」拆成两个母项，子页 id 与 URL 保持不变。
          title: t('Billing'),
          icon: CreditCard,
          badge: badges.modelPricing,
          items: getBillingSectionNavItemsByIds(t, BILLING_GROUP_IDS, {
            'model-pricing': badges.modelPricing,
          }),
        },
        {
          title: t('Payment'),
          icon: CreditCard,
          items: getBillingSectionNavItemsByIds(t, PAYMENT_GROUP_IDS),
        },
        {
          title: t('Models'),
          icon: Box,
          items: getModelsSectionNavItems(t),
        },
        {
          title: t('Request policies'),
          icon: Route,
          items: getPolicySectionNavItems(t),
        },
        {
          title: t('Security & Limits'),
          icon: ShieldAlert,
          items: getSecuritySectionNavItems(t),
        },
        {
          title: t('Console Content'),
          icon: Layout,
          items: getContentSectionNavItems(t),
        },
        {
          title: t('Operations'),
          icon: Wrench,
          items: getOperationsSectionNavItems(t),
        },
        {
          // spec 315：工单机器人与知识库（站长自行配置推理接口）。
          title: t('Support'),
          icon: LifeBuoy,
          items: getSupportSectionNavItems(t),
        },
      ],
    },
  ]
}

/**
 * Nested sidebar view for `/system-settings/*`.
 *
 * Activates the Vercel / Cloudflare-style drill-in sidebar:
 * the root navigation is replaced by the system administration
 * groups, with a "Back to Dashboard" affordance in the header.
 */
export const SYSTEM_SETTINGS_VIEW: SidebarView = {
  id: 'system-settings',
  pathPattern: /^\/system-settings(\/|$)/,
  parent: {
    to: '/dashboard/overview',
    label: 'Back to Dashboard',
  },
  getNavGroups: getSystemSettingsNavGroups,
}
