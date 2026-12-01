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
import { useAuthStore } from '@/stores/auth-store'

/**
 * 当前用户是否为超级管理员。
 *
 * 用于隐藏只对 root 开放的操作入口（例如模型测活）。接口层仍会独立校验，
 * 前端判断只是避免给出点不动或注定失败的按钮。
 */
export function useIsRoot(): boolean {
  return useAuthStore((state) => (state.auth.user?.role ?? 0) >= ROLE.SUPER_ADMIN)
}