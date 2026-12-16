import type { TFunction } from 'i18next'
import { z } from 'zod'

export const SMART_STRATEGIES = [
  'smart',
  'weighted-random',
  'least-connections',
  'random',
  'round-robin',
] as const

export type SmartStrategy = (typeof SMART_STRATEGIES)[number]

const strategyLabelKeys: Record<SmartStrategy, string> = {
  smart: 'Smart scoring',
  'weighted-random': 'Weighted random',
  'least-connections': 'Least connections',
  random: 'Random',
  'round-robin': 'Round robin',
}

export function smartStrategyLabel(t: TFunction, strategy: SmartStrategy) {
  return t(strategyLabelKeys[strategy])
}

function linesOf(value: string): string[] {
  return value
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean)
}

function groupRoutingLinesToJSON(value: string): string {
  const rules: Record<string, { priority: number; weight: number }> = {}
  for (const line of linesOf(value)) {
    const separator = line.indexOf('=')
    if (separator < 0) continue
    const group = line.slice(0, separator).trim()
    const [priorityValue, weightValue] = line
      .slice(separator + 1)
      .split(',')
      .map((part) => part.trim())
    if (group && priorityValue !== undefined && weightValue !== undefined) {
      rules[group] = { priority: Number(priorityValue), weight: Number(weightValue) }
    }
  }
  return JSON.stringify(rules)
}

function groupRoutingJSONToLines(value: string): string {
  try {
    const parsed: unknown = JSON.parse(value || '{}')
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return value
    return Object.entries(parsed as Record<string, unknown>)
      .map(([group, rawRule]) => {
        if (!rawRule || typeof rawRule !== 'object' || Array.isArray(rawRule)) {
          return `${group}=${String(rawRule)}`
        }
        const rule = rawRule as { priority?: unknown; weight?: unknown }
        if (typeof rule.priority !== 'number' || typeof rule.weight !== 'number') {
          return `${group}=${JSON.stringify(rawRule)}`
        }
        return `${group}=${rule.priority},${rule.weight}`
      })
      .filter(Boolean)
      .join('\n')
  } catch {
    return value
  }
}

function validateGroupRoutingLines(value: string, t: TFunction) {
  const seen = new Set<string>()
  for (const line of linesOf(value)) {
    const separator = line.indexOf('=')
    const fields = separator < 0 ? [] : line.slice(separator + 1).split(',')
    const group = separator < 0 ? '' : line.slice(0, separator).trim()
    const priority = fields[0]?.trim() ?? ''
    const weight = fields[1]?.trim() ?? ''
    if (!group || fields.length !== 2 || !/^\d+$/.test(priority) || !/^\d+$/.test(weight)) {
      return t('Use one "group=priority,weight" entry per line.')
    }
    if (seen.has(group)) return t('Each group can have only one routing rule.')
    seen.add(group)
    const priorityNumber = Number(priority)
    const weightNumber = Number(weight)
    if (priorityNumber > 1_000_000) return t('Priority must be between 0 and 1000000.')
    if (weightNumber > 1_000_000_000) return t('Weight must be between 0 and 1000000000.')
  }
  if (seen.size > 1_000) return t('You can configure up to 1000 groups.')
  return null
}

export function readGroupLines(raw: string): string {
  const value = (raw || '').trim()
  if (!value || value === '{}' || value === 'null') return ''
  try {
    const parsed: unknown = JSON.parse(value)
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      return Object.entries(parsed as Record<string, unknown>)
        .map(([group, strategy]) => `${group}=${String(strategy)}`)
        .join('\n')
    }
  } catch {
    // 兼容后端直接返回的 textarea 写法
  }
  return value
}

export function readPoolLines(raw: string): string {
  const value = (raw || '').trim()
  if (!value || value === '[]') return ''
  try {
    const parsed: unknown = JSON.parse(value)
    if (Array.isArray(parsed)) {
      return parsed.map((item) => String(item)).join('\n')
    }
  } catch {
    // 兼容后端直接返回的 textarea 写法
  }
  return value
}

export function groupLinesToJSON(value: string): string {
  const byGroup: Record<string, string> = {}
  for (const line of linesOf(value)) {
    const index = line.indexOf('=')
    if (index < 0) continue
    const group = line.slice(0, index).trim()
    const strategy = line.slice(index + 1).trim() as SmartStrategy
    if (group && strategy) byGroup[group] = strategy
  }
  return JSON.stringify(byGroup)
}

export function poolLinesToJSON(value: string): string {
  return JSON.stringify(linesOf(value))
}

function numberValue(raw: string | undefined, fallback: number): number {
  const value = Number(raw)
  return Number.isFinite(value) ? value : fallback
}

export function createSmartRoutingSchema(t: TFunction) {
  return z
    .object({
      groups: z.string().superRefine((value, context) => {
        const seen = new Set<string>()
        for (const line of linesOf(value)) {
          const index = line.indexOf('=')
          if (index < 0) {
            context.addIssue({
              code: 'custom',
              message: t('Use one "group=strategy" entry per line'),
            })
            return
          }
          const group = line.slice(0, index).trim()
          const strategy = line.slice(index + 1).trim()
          if (!group) {
            context.addIssue({
              code: 'custom',
              message: t('Group name cannot be empty'),
            })
            return
          }
          if (
            !SMART_STRATEGIES.includes(strategy as SmartStrategy)
          ) {
            context.addIssue({
              code: 'custom',
              message: t('Unknown routing strategy: {{strategy}}', { strategy }),
            })
            return
          }
          if (seen.has(group)) {
            context.addIssue({
              code: 'custom',
              message: t('Duplicate group: {{group}}', { group }),
            })
            return
          }
          seen.add(group)
        }
      }),
      group_routing: z.string().superRefine((value, context) => {
        const error = validateGroupRoutingLines(value, t)
        if (error) context.addIssue({ code: 'custom', message: error })
      }),
      smart_top_n: z.number().int().min(1).max(64),
      smart_explore_percent: z.number().int().min(0).max(50),
      smart_fail_cooldown_seconds: z.number().int().min(0).max(600),
      smart_min_samples: z.number().int().min(1).max(1000),
      smart_load_penalty: z.number().min(0).max(100),
      smart_latency_half_life_minutes: z.number().min(0.5).max(1440),
      auto_enabled: z.boolean(),
      auto_pool: z.string(),
    })
    .superRefine((values, context) => {
      if (values.auto_enabled && linesOf(values.auto_pool).length === 0) {
        context.addIssue({
          code: 'custom',
          path: ['auto_pool'],
          message: t(
            'Add at least one real model when the auto model is enabled'
          ),
        })
      }
    })
}

export type SmartRoutingFormValues = z.infer<
  ReturnType<typeof createSmartRoutingSchema>
>

export function smartRoutingFormValues(
  options: Record<string, string>
): SmartRoutingFormValues {
  return {
    groups: readGroupLines(options['loadbalance_setting.by_group'] || ''),
    group_routing: groupRoutingJSONToLines(
      options['group_routing_setting.by_group'] || '{}'
    ),
    smart_top_n: numberValue(
      options['loadbalance_setting.smart_top_n'],
      12
    ),
    smart_explore_percent: numberValue(
      options['loadbalance_setting.smart_explore_percent'],
      5
    ),
    smart_fail_cooldown_seconds: numberValue(
      options['loadbalance_setting.smart_fail_cooldown_seconds'],
      45
    ),
    smart_min_samples: numberValue(
      options['loadbalance_setting.smart_min_samples'],
      10
    ),
    smart_load_penalty: numberValue(
      options['loadbalance_setting.smart_load_penalty'],
      1.0
    ),
    smart_latency_half_life_minutes: numberValue(
      options['loadbalance_setting.smart_latency_half_life_minutes'],
      10
    ),
    auto_enabled: options['auto_model_setting.enabled'] === 'true',
    auto_pool: readPoolLines(options['auto_model_setting.pool'] || ''),
  }
}

export function smartRoutingOptions(
  values: SmartRoutingFormValues
): Record<string, string> {
  return {
    'group_routing_setting.by_group': groupRoutingLinesToJSON(
      values.group_routing
    ),
    'loadbalance_setting.by_group': groupLinesToJSON(values.groups),
    'loadbalance_setting.smart_top_n': String(values.smart_top_n),
    'loadbalance_setting.smart_explore_percent': String(
      values.smart_explore_percent
    ),
    'loadbalance_setting.smart_fail_cooldown_seconds': String(
      values.smart_fail_cooldown_seconds
    ),
    'loadbalance_setting.smart_min_samples': String(values.smart_min_samples),
    'loadbalance_setting.smart_load_penalty': String(
      values.smart_load_penalty
    ),
    'loadbalance_setting.smart_latency_half_life_minutes': String(
      values.smart_latency_half_life_minutes
    ),
    'auto_model_setting.enabled': String(values.auto_enabled),
    'auto_model_setting.pool': poolLinesToJSON(values.auto_pool),
  }
}
