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

/** 判断密钥是否覆盖指定分组。 */
export function tokenServesGroup(
  token: UserTokenOption,
  group: string
): boolean {
  if (!group) return false
  return tokenGroups(token).includes(group)
}

/** Media selectors display all owned keys; submission validates the choice. */
export function tokensForGroup(
  tokens: UserTokenOption[],
  _group: string
): UserTokenOption[] {
  return tokens
}
