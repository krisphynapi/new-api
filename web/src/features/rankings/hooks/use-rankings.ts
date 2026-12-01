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
import { keepPreviousData, useQuery } from '@tanstack/react-query'

import { requireServerSuccess } from '@/lib/server-error-message'

import { getRankings } from '../api'
import type { RankingMetric, RankingPeriod } from '../types'

export function useRankings(
  period: RankingPeriod,
  metric: RankingMetric = 'token'
) {
  return useQuery({
    // spec 059：metric 必须进 queryKey —— 否则切换指标时 react-query
    // 会直接命中上一次的缓存，页面显示的还是旧排序。
    queryKey: ['rankings', period, metric],
    queryFn: async () =>
      requireServerSuccess(await getRankings(period, metric)),
    staleTime: 5 * 60 * 1000,
    // spec 062：切换指标 / 周期时保留上一份数据。
    //
    // 没有它时，queryKey 一变 isLoading 就为 true，页面会命中整页 Skeleton ——
    // 老板看到的就是「一切换就刷新一次」。keepPreviousData 让旧数据一直挂到
    // 新数据到达，切换是「瞬时替换」而不是「先清空再加载」。
    placeholderData: keepPreviousData,
  })
}
