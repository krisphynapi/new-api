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
import { createFileRoute, redirect } from '@tanstack/react-router'

/**
 * 历史路径 /wild-monkey —— 业务已改名「注入中心」。
 *
 * 这里不再渲染内容，直接跳到 /inject-center：外部书签、旧链接、别人
 * 贴过的地址都不会 404。
 */
export const Route = createFileRoute('/_authenticated/wild-monkey/')({
  beforeLoad: () => {
    throw redirect({ to: '/inject-center' })
  },
})
