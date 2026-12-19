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
    const items = custom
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
    /^\/checkin-activation(?:[/?#]|$)/.test(url) ||
    /^\/(?:ads|coupons)(?:[/?#]|$)/.test(url) ||
    /^\/system-settings\/billing\/coupons(?:[/?#]|$)/.test(url)
  ) {
    return null
  }
  // title 可能是 i18n key（内置默认结构），也可能是管理员改过的字面量。
  // t() 找不到 key 时会原样返回，因此两种写法都能正确显示。
  //
  // spec 340 遗留迁移：早期版本把「注入中心」保存成「野生猴子」字面量。
  // 服务端保存的 sidebar_structure 会覆盖内置标题；这里按稳定 id 归一化旧名，
  // 避免已保存配置把旧文案继续带到界面上。
  const legacyInjectionTitle =
    /^(?:野生猴子|野猴|Wild Monkey|WildMonkey)$/i.test(item.title.trim()) ||
    item.title.trim() === 'wild_monkey'
  const titleKey = legacyInjectionTitle ? 'Injection Center' : item.title
  const title = translate ? translate(titleKey) : titleKey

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
