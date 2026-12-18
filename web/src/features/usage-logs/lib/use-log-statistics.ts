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
import { useIsFetching, useQuery } from '@tanstack/react-query'

import { requireServerSuccess } from '@/lib/server-error-message'
import { useAuthStore } from '@/stores/auth-store'

import { getLogStats, getUserLogStats } from '../api'
import { DEFAULT_LOG_STATS } from '../constants'
import { buildApiParams } from './utils'

/** Share statistics between the log list and its summary, independently of pagination. */
export function useLogStatistics(
  isAdmin: boolean,
  searchParams: Record<string, unknown>,
  enabled = true,
  live = false
) {
  const userId = useAuthStore((state) => state.auth.user?.id)
  const logsFetching = useIsFetching({ queryKey: ['logs'] })
  const {
    p: _page,
    page_size: _pageSize,
    ...filters
  } = buildApiParams({
    page: 1,
    pageSize: 1,
    searchParams,
    columnFilters: [],
    isAdmin,
  })
  return useQuery({
    queryKey: ['usage-logs-stats', isAdmin, userId, filters],
    enabled: enabled && logsFetching === 0,
    queryFn: async () => {
      const result = requireServerSuccess(
        await (isAdmin ? getLogStats(filters) : getUserLogStats(filters))
      )
      return result.data || DEFAULT_LOG_STATS
    },
    staleTime: 30_000,
    refetchInterval: live ? 3000 : false,
    refetchIntervalInBackground: live,
  })
}
