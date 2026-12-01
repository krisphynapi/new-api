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
import { api, getStatus } from '@/lib/api'

import type { SidebarStructure } from './structure'

export const SIDEBAR_STRUCTURE_OPTION_KEY = 'sidebar_structure'
export const SIDEBAR_STRUCTURE_SYSTEM_OPTION_KEY = 'sidebar_structure_system'

/** 可自定义的侧边栏范围：主控制台 / 系统设置内层。 */
export type SidebarScope = 'main' | 'system'

function optionKeyFor(scope: SidebarScope): string {
  return scope === 'system'
    ? SIDEBAR_STRUCTURE_SYSTEM_OPTION_KEY
    : SIDEBAR_STRUCTURE_OPTION_KEY
}

function statusFieldFor(scope: SidebarScope): string {
  return scope === 'system' ? 'SidebarStructureSystem' : 'SidebarStructure'
}

function parseStructure(raw: unknown): SidebarStructure | null {
  if (!raw) return null
  try {
    const parsed =
      typeof raw === 'string'
        ? (JSON.parse(raw) as SidebarStructure)
        : (raw as SidebarStructure)
    return parsed && typeof parsed === 'object' ? parsed : null
  } catch {
    return null
  }
}

/** 按范围读取侧边栏结构（登录即可读，随 /api/status 下发）。 */
export async function getSidebarStructureFor(
  scope: SidebarScope
): Promise<SidebarStructure | null> {
  try {
    const status = await getStatus()
    return parseStructure(status?.[statusFieldFor(scope)])
  } catch {
    return null
  }
}

/** 兼容旧调用：主控制台侧边栏结构。 */
export async function getSidebarStructure(): Promise<SidebarStructure | null> {
  return getSidebarStructureFor('main')
}

/** 按范围保存侧边栏结构（仅 root；服务端会做完整校验）。 */
export async function saveSidebarStructureFor(
  scope: SidebarScope,
  structure: SidebarStructure
): Promise<{ success: boolean; message?: string }> {
  try {
    const res = await api.put<{ success: boolean; message?: string }>(
      `/api/option/`,
      {
        key: optionKeyFor(scope),
        value: JSON.stringify(structure),
      }
    )
    return res.data
  } catch (error) {
    return { success: false, message: (error as Error)?.message }
  }
}

/** 兼容旧调用：保存主控制台侧边栏结构。 */
export async function saveSidebarStructure(
  structure: SidebarStructure
): Promise<{ success: boolean; message?: string }> {
  return saveSidebarStructureFor('main', structure)
}
