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
// ----------------------------------------------------------------------------
// Rankings types
// ----------------------------------------------------------------------------
//
// Shape of the real data shown on the /rankings page.

export type RankingPeriod = 'today' | 'week' | 'month' | 'year'

/**
 * 热门用户榜的排序指标（spec 059）。
 *
 * 老板要求：「我可以选默认展示 token 用量，我也可以选择请求数量」。
 */
export type RankingMetric = 'token' | 'request' | 'quota'

export type RankingCategoryId =
  | 'all'
  | 'programming'
  | 'roleplay'
  | 'marketing'
  | 'translation'
  | 'science'
  | 'finance'
  | 'health'
  | 'legal'
  | 'education'
  | 'productivity'
  | 'multimodal'

export type ModelRanking = {
  rank: number
  /** Previous rank in the same period; undefined means "new". */
  previous_rank?: number
  model_name: string
  vendor: string
  vendor_icon?: string
  category: RankingCategoryId
  /** Total tokens routed through this model in the period. */
  total_tokens: number
  /** Share of all tokens served (0..1). */
  share: number
  /** Period-over-period change in token volume (%). */
  growth_pct: number
}

export type VendorRanking = {
  rank: number
  vendor: string
  vendor_icon?: string
  total_tokens: number
  share: number
  growth_pct: number
  /** Number of distinct models from this vendor with traffic. */
  models_count: number
  /** Top model from this vendor in the period. */
  top_model: string
}

export type RankingMover = {
  model_name: string
  vendor: string
  vendor_icon?: string
  /** Positive = climbed, negative = dropped. */
  rank_delta: number
  current_rank: number
  /** Token-volume change percent. */
  growth_pct: number
}

/**
 * One sample of a model's token usage at a given timestamp.
 * Flat shape ready to feed VChart's stacked-bar spec.
 */
export type ModelHistoryPoint = {
  ts: string
  /** Pre-formatted x-axis label (e.g. "May 5", "12:00"). */
  label: string
  /** Model display name shown in tooltip / legend. */
  model: string
  vendor: string
  /** Token count routed through the model in this bucket. */
  tokens: number
}

export type ModelHistorySeries = {
  /** Flat points ready for VChart, ordered oldest → newest. */
  points: ModelHistoryPoint[]
  /** Models that appear in the series, sorted by total tokens desc. */
  models: Array<{ name: string; vendor: string; total: number }>
  /** Bucket count (used for sizing axis ticks). */
  buckets: number
}

/**
 * One sample of a vendor's market share at a given timestamp. `share` is
 * normalised within the bucket (sums to 1.0 across all vendors at the same
 * `ts`); `tokens` is preserved for tooltip use.
 */
export type VendorSharePoint = {
  ts: string
  label: string
  vendor: string
  share: number
  tokens: number
}

export type VendorShareSeries = {
  /** Flat points ready for VChart, ordered oldest → newest. */
  points: VendorSharePoint[]
  /** Vendors that appear in the series, sorted by aggregate tokens desc. */
  vendors: Array<{ name: string; total: number; share: number }>
  buckets: number
}

/**
 * One entry of the "Hot Users" leaderboard: a user ranked by the tokens they
 * consumed in the selected period, with their share of the period total.
 */
export type RankedUser = {
  rank: number
  user_id: number
  username: string
  /** 头像 URL（spec 036）：自定义头像或 GitHub 头像；空则由前端回退字母头像。 */
  avatar?: string
  /** Total tokens consumed by this user in the period. */
  total_tokens: number
  /**
   * 请求次数（spec 059）。切换排序指标时不用重新请求 —— 后端三个数都带回来了。
   */
  request_count: number
  /** 额度消耗（spec 190）：quota_data.quota 之和。 */
  total_quota: number
  /** Share of all tokens consumed in the period (0..1). */
  share: number
}

/**
 * One entry of the "Sponsors" (赞助榜) leaderboard: a user ranked by the total
 * money they have successfully topped up (all-time), with their share of the
 * total amount raised.
 */
export type RankedSponsor = {
  rank: number
  user_id: number
  username: string
  /** 头像 URL（spec 036）：自定义头像或 GitHub 头像；空则由前端回退字母头像。 */
  avatar?: string
  /** Total money (in ¥) successfully topped up by this user, all-time. */
  total_money: number
  /** Number of successful top-up orders. */
  times: number
  /** Share of all money raised (0..1). */
  share: number
}

export type RankingsSnapshot = {
  /** 周榜抽奖券竞争者数量；0 表示玩法未开通或未开启周榜。 */
  competitor_count: number
  // Overall (all categories) ------------------------------------------------
  models: ModelRanking[]
  vendors: VendorRanking[]
  /** Top users by token consumption in the period ("Hot Users"). */
  hot_users: RankedUser[]
  /** Top sponsors by all-time top-up amount ("Sponsors"). */
  sponsors: RankedSponsor[]
  /** Largest rank gainers in this period. */
  top_movers: RankingMover[]
  /** Largest rank losers in this period. */
  top_droppers: RankingMover[]
  /** Stacked-bar history of token usage by model over the period. */
  models_history: ModelHistorySeries
  /** 100%-stacked area history of token share by vendor over the period. */
  vendor_share_history: VendorShareSeries
}
