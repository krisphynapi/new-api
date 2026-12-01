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

/**
 * 野生猴子页面的实时刷新间隔（毫秒）。
 *
 * 5 秒是权衡后的取值：够快，用户盯着数字时能感觉到在动；又不至于把
 * 接口打爆（野生猴子页面通常只有一两个渠道，5 秒一次完全无压力）。
 */
export const WILD_MONKEY_POLL_INTERVAL_MS = 5_000

/**
 * 野生猴子实时刷新选项。
 *
 * - refetchInterval：每 5 秒自动刷新一次，数值与用量明细不用手动刷新。
 * - refetchIntervalInBackground: false —— 页面切到后台（用户看不到）时
 *   暂停轮询。既省流量，也避免用户切回来时看到一大串中间态。
 * - refetchOnWindowFocus：切回窗口时立刻刷一次，不用干等下一个 5 秒周期。
 */
export const wildMonkeyLiveOptions = {
  refetchInterval: WILD_MONKEY_POLL_INTERVAL_MS,
  refetchIntervalInBackground: false,
  refetchOnWindowFocus: true,
} as const
