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
import { ROLE } from '@/lib/roles'

/**
 * 数据看板的观察范围。
 *
 * - `self`：只看当前登录账号自己的用量，走 /api/data/self 与 /api/data/flow/self；
 * - `all`：看全站用量，走 /api/data 与 /api/data/flow。仅管理员及以上可选。
 */
export type DashboardViewScope = 'self' | 'all'

export const DASHBOARD_VIEW_SCOPE_STORAGE_KEY = 'dashboard-view-scope'

export function defaultDashboardViewScope(role: number): DashboardViewScope {
  return role >= ROLE.ADMIN ? 'all' : 'self'
}

/**
 * 读上一次选的范围。缓存里的 `all` 不能泄漏给已被降权的账号，
 * 所以非管理员一律回落到 `self`。
 */
export function getSavedDashboardViewScope(role: number): DashboardViewScope {
  if (typeof window === 'undefined') return defaultDashboardViewScope(role)
  try {
    const stored = window.localStorage.getItem(DASHBOARD_VIEW_SCOPE_STORAGE_KEY)
    if (stored === 'all' && role >= ROLE.ADMIN) return 'all'
    if (stored === 'self') return 'self'
  } catch {
    // Storage may be unavailable; fall back to the role default.
  }
  return defaultDashboardViewScope(role)
}

export function saveDashboardViewScope(scope: DashboardViewScope) {
  try {
    window.localStorage.setItem(DASHBOARD_VIEW_SCOPE_STORAGE_KEY, scope)
  } catch {
    // Persisting the preference is best effort.
  }
}

/** 只有管理员及以上既能看全站也能看自己；普通用户永远是个人视角。 */
export function canSwitchDashboardViewScope(role: number): boolean {
  return role >= ROLE.ADMIN
}
