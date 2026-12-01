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
import type { UserStatsGranularity, UserStatsRange } from './api'

/** 时间段：一天 / 一周 / 一个月 / 一年 */
export const RANGES: Array<{ value: UserStatsRange; labelKey: string }> = [
  { value: '1d', labelKey: '1 Day' },
  { value: '1w', labelKey: '1 Week' },
  { value: '1m', labelKey: '1 Month' },
  { value: '1y', labelKey: '1 Year' },
]

/** 粒度：按小时 / 按天 / 按周 / 按月 */
export const GRANULARITIES: Array<{ value: UserStatsGranularity; labelKey: string }> =
  [
    { value: 'hour', labelKey: 'Hourly' },
    { value: 'day', labelKey: 'Daily' },
    { value: 'week', labelKey: 'Weekly' },
    { value: 'month', labelKey: 'Monthly' },
  ]
