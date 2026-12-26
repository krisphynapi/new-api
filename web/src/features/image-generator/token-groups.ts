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
import type { UserTokenOption } from './api'

/**
 * 密钥所属分组列表（spec 177）。
 *
 * 一个密钥可以绑定多个分组，New API 用英文逗号分隔存在 `token.group`，
 * 用简单等值比较会在「密钥覆盖多分组」时漏掉匹配。
 */
export function tokenGroups(token: UserTokenOption): string[] {
  return token.group
    .split(',')
    .map((item) => item.trim())
    .filter(Boolean)
}

/** 判断密钥是否覆盖指定分组。auto 密钥按它允许的 auto 分组判断。 */
export function tokenServesGroup(
  token: UserTokenOption,
  group: string
): boolean {
  if (!group) return false
  if (group === 'auto') return token.group === 'auto'
  if (token.group === 'auto') return token.autoGroups.includes(group)
  return tokenGroups(token).includes(group)
}

/**
 * 只保留能在所选分组上提交任务的密钥。
 *
 * 之前这里直接返回全部密钥，媒体页会出现「选中密钥、提交才发现分组不支持」。
 * auto 密钥需要用户显式配置过 auto 分组；未配置时后端会回退到用户分组，
 * 这种情况无法在前端判断，因此仍保留，交给提交端校验。
 */
export function tokensForGroup(
  tokens: UserTokenOption[],
  group: string
): UserTokenOption[] {
  if (!group) return tokens
  return tokens.filter(
    (token) =>
      tokenServesGroup(token, group) ||
      (token.group === 'auto' && token.autoGroups.length === 0)
  )
}
