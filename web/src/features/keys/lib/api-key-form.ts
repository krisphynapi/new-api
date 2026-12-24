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
import type { TFunction } from 'i18next'
import { z } from 'zod'

import { parseQuotaFromDollars, quotaUnitsToDollars } from '@/lib/format'

import { DEFAULT_GROUP } from '../constants'
import {
  DEFAULT_TOKEN_MONITOR_CONFIG,
  type ApiKey,
  type ApiKeyFormData,
  type TokenMonitorConfig,
} from '../types'

// ============================================================================
// Form Schema
// ============================================================================

export interface ProtocolConversionRule {
  from: string
  to: string
}

export const PROTOCOL_RULE_OPTIONS = [
  { value: 'chat', label: 'Chat (OpenAI)' },
  { value: 'responses', label: 'Responses (OpenAI)' },
  { value: 'claude', label: 'Claude (Anthropic)' },
  { value: 'gemini', label: 'Gemini (Google)' },
] as const

export const PROTOCOL_CONVERSION_RULE_LIMIT = 8

// 序列化规则列表为后端 protocol_conversion 字段（JSON 数组），空规则返回空串
export function serializeProtocolConversionRules(
  rules: ProtocolConversionRule[]
): string {
  if (rules.length === 0) return ''
  return JSON.stringify(rules.map((rule) => ({ from: rule.from, to: rule.to })))
}

// 解析后端 protocol_conversion 字段：兼容 legacy "chat_to_responses" 与 JSON 数组
export function parseProtocolConversionRules(
  value: string | null | undefined
): ProtocolConversionRule[] {
  const trimmed = (value ?? '').trim()
  if (!trimmed) return []
  if (trimmed === 'chat_to_responses') {
    return [{ from: 'chat', to: 'responses' }]
  }
  try {
    const parsed = JSON.parse(trimmed)
    if (!Array.isArray(parsed)) return []
    return parsed
      .filter(
        (rule): rule is ProtocolConversionRule =>
          !!rule && typeof rule.from === 'string' && typeof rule.to === 'string'
      )
      .slice(0, PROTOCOL_CONVERSION_RULE_LIMIT)
  } catch {
    return []
  }
}

// Legacy configs stored `enabled` as an overall master gate. Reads must honor
// that gate so old keys remain visibly and actually off even if their old
// sub-rule flags were true.
export function readTokenMonitorConfig(
  config?: Partial<TokenMonitorConfig> | null
) {
  const merged = { ...DEFAULT_TOKEN_MONITOR_CONFIG, ...config }
  const masterEnabled = !!merged.enabled
  return {
    ...merged,
    enabled: masterEnabled,
    billing_enabled: masterEnabled && !!merged.billing_enabled,
    cache_consecutive_low: config?.cache_consecutive_low ?? 0,
    cache_enabled: masterEnabled && !!merged.cache_enabled,
  }
}

// The two switches are the source of truth in the current UI; the backend
// master gate is derived so a stale value can never suppress an active rule.
export function toTokenMonitorPayload(
  config: TokenMonitorConfig
): TokenMonitorConfig {
  return {
    ...config,
    enabled: config.billing_enabled || config.cache_enabled,
  }
}

function getTokenMonitorConfigSchema(t: TFunction) {
  return z
    .object({
      enabled: z.boolean(),
      billing_enabled: z.boolean(),
      billing_window_n: z
        .number()
        .int()
        .min(1, t('Window size must be between 1 and 1000'))
        .max(1000, t('Window size must be between 1 and 1000')),
      billing_max_high: z
        .number()
        .int()
        .min(0, t('Allowed exception count cannot be negative')),
      billing_threshold_usd: z
        .number()
        .finite()
        .gt(0, t('Threshold must be greater than 0')),
      cache_enabled: z.boolean(),
      cache_consecutive_low: z
        .number()
        .int(t('Consecutive low-hit requests must be between 0 and 1000'))
        .min(0, t('Consecutive low-hit requests must be between 0 and 1000'))
        .max(
          1000,
          t('Consecutive low-hit requests must be between 0 and 1000')
        ),
      cache_window_n: z.number().int(),
      cache_max_low: z.number().int(),
      cache_hit_threshold_percent: z
        .number()
        .finite()
        .gt(0, t('Hit rate threshold must be greater than 0 and at most 100'))
        .max(
          100,
          t('Hit rate threshold must be greater than 0 and at most 100')
        ),
    })
    .superRefine((config, ctx) => {
      if (config.billing_max_high >= config.billing_window_n) {
        ctx.addIssue({
          code: 'custom',
          path: ['billing_max_high'],
          message: t(
            'Allowed exception count must be less than the window size'
          ),
        })
      }
      if (config.cache_consecutive_low !== 0) return
      if (config.cache_window_n < 1 || config.cache_window_n > 1000) {
        ctx.addIssue({
          code: 'custom',
          path: ['cache_window_n'],
          message: t('Window size must be between 1 and 1000'),
        })
      }
      if (config.cache_max_low < 0) {
        ctx.addIssue({
          code: 'custom',
          path: ['cache_max_low'],
          message: t('Allowed exception count cannot be negative'),
        })
      } else if (config.cache_max_low >= config.cache_window_n) {
        ctx.addIssue({
          code: 'custom',
          path: ['cache_max_low'],
          message: t(
            'Allowed exception count must be less than the window size'
          ),
        })
      }
    })
}

export function getApiKeyFormSchema(t: TFunction, maxAutoGroups = 5) {
  const autoGroupLimit =
    Number.isInteger(maxAutoGroups) && maxAutoGroups > 0 ? maxAutoGroups : 5

  return z
    .object({
      name: z.string().min(1, t('Please enter a name')),
      remain_quota_dollars: z.number().optional(),
      expired_time: z.date().nullable(),
      unlimited_quota: z.boolean(),
      model_limits: z.array(z.string()),
      allow_ips: z.string().optional(),
      allow_user_quota_query: z.boolean(),
      protocol_conversion_rules: z
        .array(
          z.object({
            from: z.string(),
            to: z.string(),
          })
        )
        .max(8)
        .superRefine((rules, ctx) => {
          const seen = new Set<string>()
          rules.forEach((rule, index) => {
            if (
              !PROTOCOL_RULE_OPTIONS.some((o) => o.value === rule.from) ||
              !PROTOCOL_RULE_OPTIONS.some((o) => o.value === rule.to)
            ) {
              ctx.addIssue({
                code: 'custom',
                path: ['protocol_conversion_rules', index],
                message: t('Invalid protocol conversion rule'),
              })
            } else if (rule.from === rule.to) {
              ctx.addIssue({
                code: 'custom',
                path: ['protocol_conversion_rules', index],
                message: t('Source and target protocol must differ'),
              })
            } else if (seen.has(rule.from)) {
              ctx.addIssue({
                code: 'custom',
                path: ['protocol_conversion_rules', index],
                message: t('Duplicate source protocol'),
              })
            }
            seen.add(rule.from)
          })
        }),
      group: z.string().optional(),
      auto_groups_mode: z.enum(['inherit', 'custom']),
      auto_groups: z.array(z.string()),
      cross_group_retry: z.boolean().optional(),
      allow_rice_fallback: z.boolean(),
      monitor_config: getTokenMonitorConfigSchema(t),
      tokenCount: z.number().min(1).optional(),
    })
    .superRefine((data, ctx) => {
      if (data.group === 'auto') {
        if (
          data.auto_groups_mode === 'custom' &&
          data.auto_groups.length === 0
        ) {
          ctx.addIssue({
            code: 'custom',
            path: ['auto_groups'],
            message: t(
              'Select at least one Auto group or restore global Auto.'
            ),
          })
        }

        if (data.auto_groups.length > autoGroupLimit) {
          ctx.addIssue({
            code: 'custom',
            path: ['auto_groups'],
            message: t('Select at most {{max}} Auto groups', {
              max: autoGroupLimit,
            }),
          })
        }

        if (new Set(data.auto_groups).size !== data.auto_groups.length) {
          ctx.addIssue({
            code: 'custom',
            path: ['auto_groups'],
            message: t('Auto groups must not contain duplicates'),
          })
        }
      }

      if (data.unlimited_quota) {
        return
      }

      if (
        data.remain_quota_dollars === undefined ||
        data.remain_quota_dollars < 0
      ) {
        ctx.addIssue({
          code: 'custom',
          path: ['remain_quota_dollars'],
          message: t('Quota must be zero or greater'),
        })
      }
    })
}

export type ApiKeyFormValues = z.infer<ReturnType<typeof getApiKeyFormSchema>>

// ============================================================================
// Form Defaults
// ============================================================================

export const API_KEY_FORM_DEFAULT_VALUES: ApiKeyFormValues = {
  name: '',
  remain_quota_dollars: 10,
  expired_time: null,
  unlimited_quota: true,
  model_limits: [],
  allow_ips: '',
  allow_user_quota_query: true,
  protocol_conversion_rules: [],
  group: DEFAULT_GROUP,
  auto_groups_mode: 'inherit',
  auto_groups: [],
  cross_group_retry: true,
  allow_rice_fallback: false,
  monitor_config: { ...DEFAULT_TOKEN_MONITOR_CONFIG },
  tokenCount: 1,
}

export function getApiKeyFormDefaultValues(
  defaultUseAutoGroup: boolean
): ApiKeyFormValues {
  return {
    ...API_KEY_FORM_DEFAULT_VALUES,
    group: defaultUseAutoGroup ? 'auto' : DEFAULT_GROUP,
    auto_groups_mode: 'inherit',
    auto_groups: [],
    cross_group_retry: defaultUseAutoGroup,
  }
}

// ============================================================================
// Form Data Transformation
// ============================================================================

/**
 * Transform form data to API payload
 */
export function transformFormDataToPayload(
  data: ApiKeyFormValues
): ApiKeyFormData {
  return {
    name: data.name,
    remain_quota: data.unlimited_quota
      ? 0
      : parseQuotaFromDollars(data.remain_quota_dollars || 0),
    expired_time: data.expired_time
      ? Math.floor(data.expired_time.getTime() / 1000)
      : -1,
    unlimited_quota: data.unlimited_quota,
    model_limits_enabled: data.model_limits.length > 0,
    model_limits: data.model_limits.join(','),
    allow_ips: data.allow_ips || '',
    allow_user_quota_query: data.allow_user_quota_query,
    protocol_conversion: serializeProtocolConversionRules(
      data.protocol_conversion_rules
    ),
    group: data.group || '',
    auto_groups:
      data.group === 'auto' && data.auto_groups_mode === 'custom'
        ? data.auto_groups
        : [],
    cross_group_retry: data.group === 'auto' ? !!data.cross_group_retry : false,
    allow_rice_fallback: data.group === 'auto' && !!data.allow_rice_fallback,
    monitor_config: toTokenMonitorPayload(data.monitor_config),
  }
}

/**
 * Transform API key data to form defaults
 */
export function transformApiKeyToFormDefaults(
  apiKey: ApiKey,
  availableAutoGroups: string[] = [],
  maxAutoGroups = 5
): ApiKeyFormValues {
  const availableSet = new Set(availableAutoGroups)
  const storedAutoGroups = apiKey.auto_groups ?? []
  const autoGroups = storedAutoGroups
    .filter((group) => availableSet.has(group))
    .slice(0, Math.max(0, maxAutoGroups))
  const autoGroupsMode = storedAutoGroups.length > 0 ? 'custom' : 'inherit'

  return {
    name: apiKey.name,
    remain_quota_dollars: apiKey.unlimited_quota
      ? 0
      : quotaUnitsToDollars(apiKey.remain_quota),
    expired_time:
      apiKey.expired_time > 0 ? new Date(apiKey.expired_time * 1000) : null,
    unlimited_quota: apiKey.unlimited_quota,
    model_limits: apiKey.model_limits
      ? apiKey.model_limits.split(',').filter(Boolean)
      : [],
    allow_ips: apiKey.allow_ips || '',
    allow_user_quota_query: !!apiKey.allow_user_quota_query,
    protocol_conversion_rules: parseProtocolConversionRules(
      apiKey.protocol_conversion
    ),
    group: apiKey.group || DEFAULT_GROUP,
    auto_groups_mode: autoGroupsMode,
    auto_groups: autoGroups,
    cross_group_retry: !!apiKey.cross_group_retry,
    allow_rice_fallback: !!apiKey.allow_rice_fallback,
    monitor_config: readTokenMonitorConfig(apiKey.monitor_config),
    tokenCount: 1,
  }
}
