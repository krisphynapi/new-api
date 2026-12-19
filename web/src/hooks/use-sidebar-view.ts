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
import { useLocation } from '@tanstack/react-router'
import { useMemo } from 'react'
import { useTranslation } from 'react-i18next'

import { resolveSidebarView } from '@/components/layout/lib/sidebar-view-registry'
import type {
  NavGroup,
  NavItem,
  ResolvedSidebarView,
  SidebarBadges,
} from '@/components/layout/types'
import { applySidebarStructure } from '@/features/sidebar-customization/structure'
import { useSystemSidebarStructure } from '@/features/sidebar-customization/use-sidebar-structure'
import { useModelPricingIssueBadge } from '@/features/system-settings/models/pricing-issues'
import { hasPermission } from '@/lib/admin-permissions'
import { ROLE } from '@/lib/roles'
import {
  canAccessSettingsPath,
  getFirstAllowedSettingsUrl,
} from '@/lib/settings-permissions'
import { useAuthStore } from '@/stores/auth-store'

import { useSidebarConfig } from './use-sidebar-config'
import { useSidebarData } from './use-sidebar-data'

/** Sentinel key used for the root navigation in animation `key=` props */
const ROOT_VIEW_KEY = '__root'

/**
 * Resolve the active sidebar view for the current location.
 *
 * - Returns the matching nested {@link SidebarView} (with its nav
 *   groups) when the URL belongs to a registered drill-in workspace.
 * - Otherwise returns the root navigation, narrowed by:
 *     · admin-only group visibility (role-based);
 *     · `useSidebarConfig` (admin × user `sidebar_modules` overlay).
 *
 * Nested views are intentionally NOT passed through `useSidebarConfig`
 * — those filters target known dashboard URLs only, and gating is
 * already enforced at the route level (`beforeLoad` redirects).
 */
export function useSidebarView(): ResolvedSidebarView {
  const { t } = useTranslation()
  const pathname = useLocation({ select: (l) => l.pathname })
  const userRole = useAuthStore((s) => s.auth.user?.role)
  const user = useAuthStore((s) => s.auth.user)
  const modelPricingBadge = useModelPricingIssueBadge()
  const badges: SidebarBadges = { modelPricing: modelPricingBadge }
  const rootSidebarData = useSidebarData(badges)
  const systemSidebarStructure = useSystemSidebarStructure()
  const configFilteredRoot = useSidebarConfig(rootSidebarData.navGroups)

  const rootNavGroups = useMemo<NavGroup[]>(() => {
    const role = userRole ?? ROLE.GUEST
    const isAdmin = role >= ROLE.ADMIN
    return configFilteredRoot
      .filter((group) => (group.id === 'admin' ? isAdmin : true))
      .map((group) => {
        const allowed = (item: {
          requiredRole?: number
          requiredPermission?: { resource: string; action: string }
          requiredAnyPermission?: Array<{ resource: string; action: string }>
        }) =>
          (item.requiredRole === undefined || role >= item.requiredRole) &&
          (item.requiredPermission === undefined ||
            hasPermission(
              user,
              item.requiredPermission.resource,
              item.requiredPermission.action
            )) &&
          (item.requiredAnyPermission === undefined ||
            item.requiredAnyPermission.some((permission) =>
              hasPermission(user, permission.resource, permission.action)
            ))
        const items = group.items
          .filter(allowed)
          .map((item): NavItem => {
            if (item.id !== 'system-settings' || !item.url) return item
            const url = getFirstAllowedSettingsUrl(user)
            return url ? { ...item, url } : item
          })
          // spec 192：子项也可能带 requiredRole（如「模型监控 → 模型能力」只给 root），
          // 这里一并过滤，避免普通用户看到点进去 403 的入口。
          .map((item) => {
            if (!('items' in item) || !Array.isArray(item.items)) return item
            const children = item.items.filter(allowed)
            return { ...item, items: children } as typeof item
          })
          // 子项全被过滤掉的母项直接隐藏。
          .filter((item) => {
            if (!('items' in item) || !Array.isArray(item.items)) return true
            return item.items.length > 0
          })
        return items.length === group.items.length ? group : { ...group, items }
      })
  }, [configFilteredRoot, userRole, user])

  const view = resolveSidebarView(pathname)

  if (view) {
    const groups = view.getNavGroups(t, badges)
    // spec 192：系统设置内层侧边栏也支持自定义（增删改母项/子项、调顺序）。
    const navGroups =
      view.id === 'system-settings'
        ? applySidebarStructure(
            [
              {
                // 系统设置视图只有一个分组，这里沿用它的标题，
                // 只让自定义结构接管母项/子项与顺序。
                id: 'system-settings',
                title: groups[0]?.title ?? '',
                items: groups.flatMap((group) => group.items),
              },
            ],
            systemSidebarStructure,
            (key) => t(key)
          )
        : groups
    const visibleGroups = navGroups.map((group) => ({
      ...group,
      items: group.items.flatMap((item): NavItem[] => {
        if (view.id !== 'system-settings') return [item]
        if (item.items) {
          const items = item.items.filter((child) =>
            Boolean(child.url && canAccessSettingsPath(user, child.url))
          )
          return items.length ? [{ ...item, items }] : []
        }
        if ('url' in item && item.url) {
          return canAccessSettingsPath(user, item.url) ? [item] : []
        }
        return []
      }),
    }))
    return {
      key: view.id,
      view,
      navGroups: visibleGroups,
    }
  }

  return {
    key: ROOT_VIEW_KEY,
    view: null,
    navGroups: rootNavGroups,
  }
}
