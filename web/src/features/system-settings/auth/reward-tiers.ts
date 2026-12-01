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
export type RewardTier = { completed: number; quota: number }

const DEFAULT_TIERS: RewardTier[] = [
  { completed: 1, quota: 0 },
  { completed: 2, quota: 0 },
  { completed: 3, quota: 0 },
]

export function parseRewardTiers(raw: string | undefined): RewardTier[] {
  try {
    const parsed = JSON.parse(raw ?? '')
    if (Array.isArray(parsed)) {
      return parsed.map((item) => ({
        completed: Number(item?.completed) || 0,
        quota: Number(item?.quota) || 0,
      }))
    }
  } catch {
    /* fall through to defaults */
  }
  return DEFAULT_TIERS
}
