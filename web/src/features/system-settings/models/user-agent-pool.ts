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

export type UserAgentPoolEntry = {
  value: string
  weight: number
}

export function parseUserAgentPool(
  raw: string | undefined | null
): UserAgentPoolEntry[] {
  const text = (raw ?? '').toString().trim()
  if (!text) return []
  try {
    const parsed: unknown = JSON.parse(text)
    if (!Array.isArray(parsed)) return []
    return parsed
      .map((item): UserAgentPoolEntry => {
        if (typeof item === 'string') {
          return { value: item, weight: 1 }
        }
        if (item && typeof item === 'object') {
          const record = item as Record<string, unknown>
          const value = typeof record.value === 'string' ? record.value : ''
          const weight = Number(record.weight)
          return {
            value,
            weight:
              Number.isFinite(weight) && weight > 0 ? Math.floor(weight) : 1,
          }
        }
        return { value: '', weight: 1 }
      })
      .filter((entry) => entry.value.trim() !== '')
  } catch {
    return []
  }
}
