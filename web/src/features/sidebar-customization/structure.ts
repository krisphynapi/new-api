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
import type { NavGroup, NavItem } from '@/components/layout/types'

import { resolveSidebarIcon } from './icon-registry'

/** 后端下发的侧边栏结构（对应 Go 侧 setting.SidebarStructure）。 */
export type SidebarStructureItem = {
  id: string
  title: string
  url?: string
  icon?: string
  parent_id?: string
  required_role?: number
  items?: SidebarStructureItem[]
}

export type SidebarStructureSection = {
  id: string
  items: SidebarStructureItem[]
}

export type SidebarStructure = {
  sections?: SidebarStructureSection[]
}

/**
 * 把后端配置合并进内置导航（spec 182）。
 *
 * 合并策略是「按分组覆盖」：
 *   - 某个分组在配置里出现 → 整组使用配置里的母项/子项与顺序；
 *   - 某个分组没配置 → 保留内置默认项。
 * 这样管理员可以只调整关心的分组（比如只重排「常规」），不影响其它分组。
 *
 * 过滤仍然生效：配置里带的 requiredRole 会传给下游，可见性判断照常工作。
 */
type NavPermissionMeta = Pick<
  NavItem,
  'requiredPermission' | 'requiredAnyPermission'
>

export function applySidebarStructure(
  defaults: NavGroup[],
  structure: SidebarStructure | null | undefined,
  translate?: (key: string) => string
): NavGroup[] {
  if (!structure || !Array.isArray(structure.sections)) return defaults

  const bySection = new Map<string, SidebarStructureItem[]>()
  for (const section of structure.sections) {
    if (!section || typeof section.id !== 'string') continue
    if (!Array.isArray(section.items)) continue
    bySection.set(section.id, section.items)
  }
  if (bySection.size === 0) return defaults

  return defaults.map((group) => {
    const custom = bySection.get(group.id ?? '')
    if (!custom) return group
    const permissionsById = new Map<string, NavPermissionMeta>()
    for (const defaultItem of group.items) {
      const entries =
        'items' in defaultItem && Array.isArray(defaultItem.items)
          ? [defaultItem, ...defaultItem.items]
          : [defaultItem]
      for (const entry of entries) {
        if (!entry.id) continue
        if (
          entry.requiredPermission === undefined &&
          entry.requiredAnyPermission === undefined
        ) {
          continue
        }
        permissionsById.set(entry.id, {
          ...(entry.requiredPermission !== undefined
            ? { requiredPermission: entry.requiredPermission }
            : {}),
          ...(entry.requiredAnyPermission !== undefined
            ? { requiredAnyPermission: entry.requiredAnyPermission }
            : {}),
        })
      }
    }
    // 历史默认结构里的「模型管理 / 状态管理」已从内置菜单移除（状态设置
    // 改由模型状态页齿轮进入），但旧的自定义侧栏可能仍保存着这两个 id。
    // 保留它们的权限映射，避免自定义侧栏里的旧入口绕过权限校验。
    if (group.id === 'admin') {
      const legacyAdminPermissions: NavPermissionMeta = {
        requiredAnyPermission: [
          { resource: 'model', action: 'read' },
          { resource: 'priority_queue', action: 'read' },
        ],
      }
      for (const legacyId of ['model-management', 'status-management']) {
        if (!permissionsById.has(legacyId)) {
          permissionsById.set(legacyId, legacyAdminPermissions)
        }
      }
    }
    const items = normalizeSidebarItems(custom, translate)
      .map((item) => toNavItem(item, translate, permissionsById))
      .filter((item): item is NavItem => item !== null)
    // 配置存在但没有任何合法条目时保留默认，避免配置写错导致整组消失
    if (items.length === 0) return group

    // 配置里显式出现的分组以配置为准：管理员删掉的项就真正删除，
    // 不再把内置默认项补回（否则「隐藏/删除」永远不生效）。
    // 改名、换图标、调顺序照常按配置生效；空分组在前面已有默认兜底。
    return { ...group, items }
  })
}

/**
 * 清理早期默认结构留下的导航噪音：
 *   - 仅含一个子项的默认父级直接提升为子项（少一次展开/点击）；
 *   - 模型状态设置移入模型状态页右上角齿轮，不再占管理端侧栏；
 *   - 默认遗留标题统一到现存术语（管理员工单、玩法管理、模型调用分析）。
 *
 * 仅对仍使用默认 id + 默认标题的条目生效，管理员自定义改名或增加子项的结构原样保留。
 */
function titleMatches(
  title: string,
  key: string,
  translate?: (key: string) => string
): boolean {
  if (title === key) return true
  return !!translate && translate(key) === title
}

function normalizeSidebarItems(
  items: SidebarStructureItem[],
  translate?: (key: string) => string
): SidebarStructureItem[] {
  const out: SidebarStructureItem[] = []
  for (const item of items) {
    if (
      item.id === 'model-monitoring' &&
      item.items?.length === 1 &&
      item.items[0]?.id === 'model-status' &&
      titleMatches(item.title, 'Model Monitoring', translate)
    ) {
      const child = item.items[0]
      out.push({
        ...child,
        required_role:
          child.required_role || item.required_role
            ? Math.max(child.required_role ?? 0, item.required_role ?? 0)
            : undefined,
      })
      continue
    }

    if (
      item.id === 'system-activity' &&
      item.items?.length === 1 &&
      item.items[0]?.id === 'questionnaires' &&
      titleMatches(item.title, 'System Activity', translate)
    ) {
      const child = item.items[0]
      out.push({
        ...child,
        required_role:
          child.required_role || item.required_role
            ? Math.max(child.required_role ?? 0, item.required_role ?? 0)
            : undefined,
      })
      continue
    }

    if (
      item.id === 'model-management' &&
      item.items?.length === 1 &&
      item.items[0]?.id === 'status-management' &&
      titleMatches(item.title, 'Model Management', translate) &&
      titleMatches(item.items[0].title, 'Status Management', translate)
    ) {
      // 状态设置入口已移到「模型状态」页右上角齿轮。
      continue
    }

    let title = item.title
    if (
      item.id === 'ticket-admin' &&
      titleMatches(item.title, 'Support tickets', translate)
    ) {
      title = translate ? translate('Ticket Management') : 'Ticket Management'
    } else if (
      item.id === 'lucky-wheel-admin' &&
      (item.title === '玩法管理' ||
        titleMatches(item.title, 'Game Management', translate))
    ) {
      title = translate ? translate('Game Management') : 'Game Management'
    } else if (
      item.id === 'dashboard' &&
      titleMatches(item.title, 'Dashboard', translate)
    ) {
      title = translate
        ? translate('Model Call Analytics')
        : 'Model Call Analytics'
    }

    out.push(
      item.items?.length
        ? {
            ...item,
            title,
            items: normalizeSidebarItems(item.items, translate),
          }
        : { ...item, title }
    )
  }
  return out
}

function toNavItem(
  item: SidebarStructureItem,
  translate?: (key: string) => string,
  permissionsById?: Map<string, NavPermissionMeta>
): NavItem | null {
  if (!item || typeof item.title !== 'string' || !item.title.trim()) return null
  const url = typeof item.url === 'string' ? item.url.trim() : ''
  if (
    /^(?:ads|ads-review|coupons|checkin-activation)$/.test(item.id) ||
    /^(?:wild-monkey-ops|wild_monkey_ops)$/.test(item.id) ||
    /^(?:wild-monkey|inject-center|media-processing|media-workbench|media-audio|media-video)$/.test(
      item.id
    ) ||
    /^\/checkin-activation(?:[/?#]|$)/.test(url) ||
    /^\/(?:ads|coupons|inject-center|wild-monkey|image-generator)(?:[/?#]|$)/.test(
      url
    ) ||
    /^\/system-settings\/billing\/coupons(?:[/?#]|$)/.test(url)
  ) {
    return null
  }
  // title 可能是 i18n key（内置默认结构），也可能是管理员改过的字面量。
  // t() 找不到 key 时会原样返回，因此两种写法都能正确显示。
  const title = translate ? translate(item.title) : item.title

  const icon = resolveSidebarIcon(item.icon)
  const requiredRole = item.required_role
  const builtinPermissions = item.id ? permissionsById?.get(item.id) : undefined
  const permissionProps: NavPermissionMeta = {
    ...(builtinPermissions?.requiredPermission !== undefined
      ? { requiredPermission: builtinPermissions.requiredPermission }
      : {}),
    ...(builtinPermissions?.requiredAnyPermission !== undefined
      ? { requiredAnyPermission: builtinPermissions.requiredAnyPermission }
      : {}),
  }

  const children = Array.isArray(item.items)
    ? item.items
        .map((child) => toNavItem(child, translate, permissionsById))
        .filter((child): child is NavItem => child !== null)
    : []

  if (children.length > 0) {
    return {
      // id 必须透传：合并时靠它与内置项对齐，避免同一项出现两次
      id: item.id,
      title,
      icon,
      ...(requiredRole ? { requiredRole } : {}),
      ...permissionProps,
      items: children.map((child) => ({
        id: 'id' in child ? child.id : undefined,
        title: child.title,
        icon: child.icon,
        url: 'url' in child && child.url ? child.url : '',
        ...('requiredRole' in child && child.requiredRole
          ? { requiredRole: child.requiredRole }
          : {}),
        ...(child.requiredPermission !== undefined
          ? { requiredPermission: child.requiredPermission }
          : {}),
        ...(child.requiredAnyPermission !== undefined
          ? { requiredAnyPermission: child.requiredAnyPermission }
          : {}),
      })),
    }
  }

  // 叶子条目必须有地址，否则点击无处可去
  if (!url) return null

  return {
    id: item.id,
    title,
    url,
    icon,
    ...(requiredRole ? { requiredRole } : {}),
    ...permissionProps,
  }
}

/** 统计配置里的母项/子项数量，供设置页展示摘要。 */
export function countSidebarItems(
  structure: SidebarStructure | null | undefined
): { parents: number; children: number } {
  let parents = 0
  let children = 0
  for (const section of structure?.sections ?? []) {
    for (const item of section.items ?? []) {
      parents += 1
      children += (item.items ?? []).length
    }
  }
  return { parents, children }
}
