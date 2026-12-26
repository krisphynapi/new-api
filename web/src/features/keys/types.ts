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
import { z } from 'zod'

// ============================================================================
// API Key Schema & Types
// ============================================================================

export const tokenMonitorConfigSchema = z.object({
  enabled: z.boolean(),
  billing_enabled: z.boolean(),
  billing_window_n: z.number(),
  billing_max_high: z.number(),
  billing_threshold_usd: z.number(),
  cache_enabled: z.boolean(),
  cache_window_n: z.number(),
  cache_consecutive_low: z.number().optional(),
  cache_max_low: z.number(),
  cache_hit_threshold_percent: z.number(),
})

export type TokenMonitorConfig = z.infer<typeof tokenMonitorConfigSchema>

export const DEFAULT_TOKEN_MONITOR_CONFIG = {
  enabled: false,
  billing_enabled: false,
  billing_window_n: 10,
  billing_max_high: 4,
  billing_threshold_usd: 1.5,
  cache_enabled: false,
  cache_window_n: 10,
  cache_consecutive_low: 5,
  cache_max_low: 4,
  cache_hit_threshold_percent: 65,
} satisfies TokenMonitorConfig

export const tokenMonitorCacheSampleSchema = z.object({
  rate: z.number(),
  at: z.number().optional(),
})

export type TokenMonitorCacheSample = z.infer<
  typeof tokenMonitorCacheSampleSchema
>

export const tokenMonitorRuntimeSchema = z.object({
  cache_samples: z
    .array(tokenMonitorCacheSampleSchema)
    .nullish()
    .transform((samples) => samples ?? []),
})

export type TokenMonitorRuntime = z.infer<typeof tokenMonitorRuntimeSchema>

export const apiKeySchema = z.object({
  id: z.number(),
  name: z.string(),
  key: z.string(),
  status: z.number(), // 1: enabled, 2: disabled, 3: expired, 4: exhausted
  remain_quota: z.number(),
  used_quota: z.number(),
  unlimited_quota: z.boolean(),
  expired_time: z.number(), // -1 for never expires
  created_time: z.number(),
  accessed_time: z.number(),
  group: z.string().nullish().default(''),
  auto_groups: z.array(z.string()).nullish().default(null),
  cross_group_retry: z
    .preprocess((v) => {
      if (v === 1) return true
      if (v === 0) return false
      return v
    }, z.boolean())
    .optional()
    .default(false),
  allow_rice_fallback: z.boolean().optional().default(false),
  model_limits_enabled: z.boolean(),
  model_limits: z.string().nullish().default(''),
  allow_ips: z.string().nullish().default(''),
  allow_user_quota_query: z.boolean().optional().default(false),
  protocol_conversion: z.string().nullish().default(''),
  monitor_config: tokenMonitorConfigSchema.optional(),
  monitor_started_at: z.number().optional(),
  monitor_runtime: tokenMonitorRuntimeSchema.optional(),
  monitor_triggered_rule: z.string().nullish(),
  monitor_triggered_at: z.number().optional(),
})

export type ApiKey = z.infer<typeof apiKeySchema>

// ============================================================================
// API Request/Response Types
// ============================================================================

export interface ApiResponse<T = unknown> {
  success: boolean
  message?: string
  data?: T
}

export interface GetApiKeysParams {
  p?: number
  size?: number
}

export interface GetApiKeysResponse {
  success: boolean
  message?: string
  data?: {
    items: ApiKey[]
    total: number
    page: number
    page_size: number
  }
}

export interface SearchApiKeysParams {
  keyword?: string
  token?: string
  p?: number
  size?: number
}

export interface ApiKeyFormData {
  name: string
  remain_quota: number
  expired_time: number
  unlimited_quota: boolean
  model_limits_enabled: boolean
  model_limits: string
  allow_ips: string
  allow_user_quota_query: boolean
  protocol_conversion: string
  group: string
  auto_groups: string[]
  cross_group_retry: boolean
  allow_rice_fallback: boolean
  monitor_config: TokenMonitorConfig
}

export interface TokenAutoGroupsConfig {
  groups: string[]
  max_count: number
}

// ============================================================================
// Dialog Types
// ============================================================================

export type ApiKeysDialogType =
  | 'create'
  | 'update'
  | 'delete'
  | 'batch-delete'
  | 'cc-switch'
