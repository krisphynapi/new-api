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
import { useQuery } from '@tanstack/react-query'
import { AnimatePresence, motion, useReducedMotion } from 'motion/react'

import { Sidebar, SidebarContent, SidebarRail } from '@/components/ui/sidebar'
import { useLayout } from '@/context/layout-provider'
import { useResourceMatchUnread } from '@/features/resource-match/api'
import { adminGetTicketUnread, getTicketUnread } from '@/features/tickets/api'
import { useSidebarView } from '@/hooks/use-sidebar-view'
import { MOTION_TRANSITION, MOTION_VARIANTS } from '@/lib/motion'
import { useAuthStore } from '@/stores/auth-store'

import type { NavGroup as NavGroupData, NavItem } from '../types'
import { NavGroup } from './nav-group'
import { SidebarViewHeader } from './sidebar-view-header'

/**
 * Application sidebar.
 *
 * Adopts the Vercel / Cloudflare "drill-in" pattern: the URL drives
 * which sidebar *view* is rendered. Clicking a top-level entry like
 * `System Settings` swaps the sidebar to a contextual workspace —
 * with a `← Back to Dashboard` affordance — instead of stacking the
 * sub-navigation inside the root tree.
 *
 * Architecture:
 *   - View resolution + filtering: {@link useSidebarView}
 *   - View registry: `layout/lib/sidebar-view-registry.ts`
 *   - Per-view header: {@link SidebarViewHeader}
 *
 * Adding a new nested view only requires registering a {@link SidebarView}
 * in the registry; this component requires no changes.
 */
/**
 * 把未读数写进侧边栏条目：/tickets 显示个人未读，/tickets/admin 显示待处理数，
 * /resource-match 显示资源对接会话未读。
 */
function withTicketBadges(
  groups: NavGroupData[],
  userCount: number,
  adminCount: number,
  resourceMatchCount: number
): NavGroupData[] {
  const badgeFor = (url?: string) => {
    if (!url) return undefined
    if (url.startsWith('/tickets/admin'))
      return adminCount > 0 ? String(adminCount) : undefined
    if (url.startsWith('/tickets'))
      return userCount > 0 ? String(userCount) : undefined
    if (url.startsWith('/resource-match')) {
      return resourceMatchCount > 0 ? String(resourceMatchCount) : undefined
    }
    return undefined
  }
  const mapItems = (items: NavItem[]): NavItem[] =>
    items.map((item) => {
      const badge = badgeFor('url' in item ? item.url : undefined) ?? item.badge
      if ('items' in item && Array.isArray(item.items)) {
        return { ...item, badge, items: mapItems(item.items) } as NavItem
      }
      return { ...item, badge } as NavItem
    })
  return groups.map((group) => ({ ...group, items: mapItems(group.items) }))
}

export function AppSidebar() {
  const { collapsible, variant } = useLayout()
  const { key, view, navGroups } = useSidebarView()
  const shouldReduce = useReducedMotion()
  const role = useAuthStore((state) => state.auth.user?.role ?? 0)
  const signedIn = role > 0
  const userUnread = useQuery({
    queryKey: ['ticket', 'unread'],
    queryFn: getTicketUnread,
    enabled: signedIn,
    staleTime: 30_000,
    refetchInterval: 60_000,
  })
  const adminUnread = useQuery({
    queryKey: ['ticket', 'admin', 'unread'],
    queryFn: adminGetTicketUnread,
    enabled: role >= 10,
    staleTime: 30_000,
    refetchInterval: 60_000,
  })
  const resourceMatchUnread = useResourceMatchUnread(signedIn)
  const decoratedGroups = signedIn
    ? withTicketBadges(
        navGroups,
        userUnread.data ?? 0,
        role >= 10 ? (adminUnread.data ?? 0) : 0,
        resourceMatchUnread.data?.total ?? 0
      )
    : navGroups

  return (
    <Sidebar collapsible={collapsible} variant={variant}>
      {view && <SidebarViewHeader view={view} />}

      <SidebarContent className='py-2'>
        <AnimatePresence mode='wait' initial={false}>
          <motion.div
            key={key}
            initial={
              shouldReduce ? false : MOTION_VARIANTS.sidebarSlide.initial
            }
            animate={MOTION_VARIANTS.sidebarSlide.animate}
            exit={shouldReduce ? undefined : MOTION_VARIANTS.sidebarSlide.exit}
            transition={MOTION_TRANSITION.fast}
            className='flex flex-col'
          >
            {decoratedGroups.map((props) => (
              <NavGroup key={props.id || props.title} {...props} />
            ))}
          </motion.div>
        </AnimatePresence>
      </SidebarContent>

      <SidebarRail />
    </Sidebar>
  )
}
