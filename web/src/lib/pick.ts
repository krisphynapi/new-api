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
 * pick —— 按条件从一组候选值里挑一个，替代嵌套三元表达式。
 *
 * 嵌套三元（`a ? x : b ? y : z`）在需要再嵌一层就很难读，
 * 这里用「条件 → 值」的映射把分支摊平：
 *
 *   const label = pick([
 *     [metric === 'request', t('Ranked by requests')],
 *     [metric === 'quota', t('Ranked by quota consumed')],
 *   ], t('Ranked by tokens consumed'))
 *
 * 条件按顺序求值，命中第一个即返回；都不命中则返回默认值。
 */
export function pick<T>(
  cases: readonly (readonly [boolean, T])[],
  fallback: T
): T {
  for (const [matched, value] of cases) {
    if (matched) return value
  }
  return fallback
}

/**
 * pickBy —— 从 Record 里按 key 取值，缺失时返回默认值。
 *
 * 用于「枚举值 → 展示内容」这类固定映射：
 *
 *   const palette = pickBy(RANK_PALETTE, rank, RANK_PALETTE_DEFAULT)
 */
export function pickBy<K extends PropertyKey, V>(
  table: Record<K, V>,
  key: K,
  fallback: V
): V {
  return Object.prototype.hasOwnProperty.call(table, key) ? table[key] : fallback
}
