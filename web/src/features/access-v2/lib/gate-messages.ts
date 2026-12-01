/*
 * access_v2 —— 兼容层：仅保留注册/登录错误提示与历史封禁原因标签所需的
 * 纯展示函数。旧风控规则表、事件摘要、等级映射等已随旧体系一并删除。
 * 这里不发起任何请求、不写任何状态。
 *
 * 所有文案均为英文 i18n 键（en.json 为基准，其它语言按 key 翻译）。
 */

import { t as staticT } from 'i18next'

export interface GateBlockedPayload {
  code?: string
  reason_kind?: string
  reasonKind?: string
  retry_after_hours?: number
  retryAfterHours?: number
  permanent?: boolean
  message?: string
}

const RULE_LABEL_KEYS: Record<string, string> = {
  rapid_register: 'Rapid batch registration',
  same_ip_multi_register: 'Multiple registrations from the same IP',
  same_device_multi_register: 'Multiple registrations from the same device',
  invite_farming: 'Invite chain with zero spend',
  invite_burst: 'Invite burst',
  pre_deleted_cluster: 'Related pre-deleted cluster',
  user_behavior_anomaly: 'Abnormal user behavior',
  banned_identity_reuse: 'Reusing a banned identity',
  shared_identity_cluster: 'Shared identity cluster',
  pattern_cluster: 'Template batch naming',
  token_name_cluster: 'Token name template farming',
}

/** 历史 rule_key → 可读标签（旧数据展示用；新体系不再产生这些 key）。 */
export function riskRuleLabel(ruleKey: string): string {
  if (!ruleKey) return staticT('Manual action')
  return staticT(RULE_LABEL_KEYS[ruleKey] ?? ruleKey)
}

/** 注册/登录被拦时的中性提示（access_v2 下后端已不再返回 RISK_BLOCKED，保留兼容）。 */
export function riskBlockedMessage(
  t: (key: string, opts?: Record<string, unknown>) => string,
  payload: GateBlockedPayload,
): string {
  if (payload.message) return payload.message
  const hours = payload.retry_after_hours ?? payload.retryAfterHours ?? 0
  if (hours > 0) {
    return t('Too many attempts. Please try again in about {{hours}} hours.', { hours })
  }
  return t('This request cannot be completed right now. Please try again later.')
}

export function readRiskBlockedPayload(error: unknown): GateBlockedPayload | null {
  if (!error || typeof error !== 'object') return null
  const e = error as Record<string, unknown>
  const resp = e.response as { data?: Record<string, unknown> } | undefined
  const data = (e.data ?? resp?.data ?? {}) as Record<string, unknown>
  const code = data.code ?? e.code
  if (code !== 'RISK_BLOCKED' && code !== 'ACCOUNT_DISABLED') return null
  return {
    code: String(code),
    reason_kind: typeof data.reason_kind === 'string' ? data.reason_kind : undefined,
    retry_after_hours: typeof data.retry_after_hours === 'number' ? data.retry_after_hours : undefined,
    permanent: data.permanent === true,
    message: typeof data.message === 'string' ? data.message : undefined,
  }
}
