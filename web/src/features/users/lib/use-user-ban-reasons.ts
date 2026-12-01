/*
Copyright (C) 2023-2026 QuantumNous

This program is free software: you can redistribute it and/or modify
it under the terms of the GNU Affero General Public License as
published by the Free Software Foundation, either version 3 of the License, or
(at your option) any later version.

This program is distributed in the hope that it will be useful,
but WITHOUT ANY WARRANTY; without even the implied warranty of
MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE. See the
GNU Affero General Public License for more details.

You should have received a copy of the GNU Affero General Public License
along with this program. If not, see <https://www.gnu.org/licenses/>.

For commercial licensing, please contact support@quantumnous.com
*/
import { useQuery } from '@tanstack/react-query'

import { getUserBanReasons, type UserBanReason } from '../lib/ban-reasons'

/**
 * useUserBanReasons 取一批账号的封禁原因与关联决策流水。
 *
 * 一次请求覆盖整页（避免 N+1），返回按 user_id 建好的索引，列渲染时
 * 直接按 ID 取。数据是实时关联的 —— 管理员刚封的账号，刷新列表就能看到
 * 原因与触发它的事件。
 */
export function useUserBanReasons(userIds: number[]) {
  // queryKey 必须用**稳定字符串**。
  //
  // 直接把数组放进 queryKey 是个坑：users.map() 每次渲染都产出新数组，
  // queryKey 跟着变，React Query 会当成「另一个 query」不停重取，
  // 数据回来时可能对不上号 —— 表现为「明明封了却显示无限制」。
  const idsKey = userIds.join(',')
  const query = useQuery({
    queryKey: ['user-ban-reasons', idsKey],
    queryFn: () => getUserBanReasons({ ids: userIds }),
    enabled: userIds.length > 0,
    // 保持上一批数据，刷新时列内容不会突然变空。
    placeholderData: (previous) => previous,
  })

  const index = new Map<number, UserBanReason>()
  for (const item of query.data ?? []) {
    index.set(item.user_id, item)
  }

  return { ...query, byUserId: index }
}
