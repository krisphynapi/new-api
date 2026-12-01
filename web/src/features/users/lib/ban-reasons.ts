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
import { api } from '@/lib/api'
import { requireServerSuccess } from '@/lib/server-error-message'

// access_v2：旧 /api/risk/admin/ban-reasons 与 risk_events 表已删除。
// 用户列表的「封禁原因」改为从唯一状态源的审计流水聚合，不再依赖旧体系。
interface AccountAccessAuditRow {
  id: number
  user_id: number
  actor_id: number
  decision_id: string
  action: string
  reason: string
  source: string
  rule_id: string
  before: string
  after: string
  evidence: string
  version: number
  created_at: number
}

/**
 * UserBanReason 一个账号的封禁原因 + 关联决策流水。
 *
 * events 保留旧字段名以兼容 UserBanReasonCell，但内容来自新审计表：
 * 每条 disable/enable 都是一条可回溯的决策（decision_id / 来源 / 时间）。
 */
export interface UserBanReason {
  user_id: number
  username: string
  status: number
  remark: string
  banned_at: number
  events: BanReasonEvent[]
}

export interface BanReasonEvent {
  id: number
  rule_key: string
  level: string
  status: string
  title?: string
  evidence?: string
  handle_note?: string
  created_at?: number
}

// 新审计里的 source / rule_id 都是内部标识符，映射成可读的静态 i18n key。
const SOURCE_LABEL_KEYS: Record<string, string> = {
  access_v2_panel: 'Manually disabled in console',
  user_manage: 'User management action',
  access_v2_gate: 'Master switch change',
  access_v2_rule: 'Detection rule change',
  risk_v2: 'Detection decision',
  manual: 'Manual action',
}

/** 把一条审计行映射成列组件能展示的事件形状。 */
function toBanReasonEvent(row: AccountAccessAuditRow): BanReasonEvent {
  const isDisable = row.action === 'disable'
  const labelKey = SOURCE_LABEL_KEYS[row.source] ?? SOURCE_LABEL_KEYS[row.rule_id]
  return {
    id: row.id,
    // 列组件用 riskRuleLabel(staticT(key)) 展示；没有映射时退回可读的 source 原文。
    rule_key: labelKey ?? row.source ?? row.rule_id ?? 'manual',
    level: isDisable ? 'high' : 'medium',
    status: row.action,
    title: row.reason || row.action,
    evidence: row.evidence || row.decision_id || undefined,
    created_at: row.created_at,
  }
}

/**
 * getUserBanReasons 批量取账号的封禁原因与关联决策流水。
 *
 * 一次请求覆盖整页（避免 N+1）。只把「停用类」决策作为封禁原因展示；
 * 账号当前 remark 由用户列表自身提供，这里只负责关联历史决策。
 */
export async function getUserBanReasons(params: {
  ids?: number[]
}): Promise<UserBanReason[]> {
  const ids = params.ids ?? []
  if (ids.length === 0) return []
  const res = await api.get<{
    success: boolean
    data: AccountAccessAuditRow[]
  }>('/api/account-access/audit', {
    // 后端 ids 模式按 uid 各自取最近 10 条，忽略 limit；这里不再传无效参数。
    params: { ids: ids.join(',') },
  })
  const payload = requireServerSuccess(res.data as {
    success: boolean
    data: AccountAccessAuditRow[]
  })
  const rows = payload.data ?? []
  // 后端按 id DESC 返回；显式再排一次，不依赖隐式顺序。
  rows.sort((a, b) => b.id - a.id)
  const grouped = new Map<number, AccountAccessAuditRow[]>()
  for (const row of rows) {
    const list = grouped.get(row.user_id) ?? []
    list.push(row)
    grouped.set(row.user_id, list)
  }
  const out: UserBanReason[] = []
  for (const [userId, list] of grouped) {
    // 只有「最新一次状态变更是 disable」才算被封；若之后又 enable 了，
    // 该账号是启用状态，绝不能再显示红色封禁徽章。
    const latest = list[0]
    if (latest.action !== 'disable') continue
    out.push({
      user_id: userId,
      username: '',
      status: common_UserStatusDisabled,
      remark: latest.reason,
      banned_at: latest.created_at,
      events: list.slice(0, 10).map(toBanReasonEvent),
    })
  }
  return out
}

const common_UserStatusDisabled = 2
