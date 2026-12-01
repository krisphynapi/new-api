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

import { getSidebarStructure, getSidebarStructureFor } from './api'
import type { SidebarStructure } from './structure'

/**
 * 读取管理员自定义的侧边栏结构（spec 182）。
 *
 * 结构随 /api/status 下发，登录用户都能拿到自己看到的侧边栏；
 * 5 分钟缓存一次，管理员保存后由设置页主动失效缓存。
 */
export function useSidebarStructure(): SidebarStructure | null {
  const query = useQuery({
    queryKey: ['sidebar-structure'],
    queryFn: getSidebarStructure,
    staleTime: 5 * 60_000,
    retry: false,
  })
  return query.data ?? null
}

/**
 * 读取「系统设置」内层侧边栏的自定义结构（spec 192）。
 *
 * 与主控制台侧边栏共用 /api/status，只是取另一个字段，
 * 因此这里单独缓存一份，避免两个范围互相覆盖。
 */
export function useSystemSidebarStructure(): SidebarStructure | null {
  const query = useQuery({
    queryKey: ['sidebar-structure', 'system'],
    queryFn: () => getSidebarStructureFor('system'),
    staleTime: 5 * 60_000,
    retry: false,
  })
  return query.data ?? null
}
