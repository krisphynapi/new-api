import { useQuery } from '@tanstack/react-query'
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
import { useMemo } from 'react'

import { getUserBanReasons, type UserBanReason } from '../lib/ban-reasons'

/**
 * useUserBanReasons 取一批账号的封禁原因与关联决策流水。
 *
 * 一次请求覆盖整页（避免 N+1），返回按 user_id 建好的索引，列渲染时
 * 直接按 ID 取。数据是实时关联的 —— 管理员刚封的账号，刷新列表就能看到
 * 原因与触发它的事件。
 */
export function useUserBanReasons(userIds: number[]) {
  const idsKey = userIds.join(',')
  const query = useQuery({
    queryKey: ['user-ban-reasons', idsKey],
    queryFn: () => getUserBanReasons({ ids: userIds }),
    enabled: userIds.length > 0,
  })
  const byUserId = useMemo(
    () =>
      new Map<number, UserBanReason>(
        query.data?.map((item) => [item.user_id, item])
      ),
    [query.data]
  )
  return { ...query, byUserId }
}
