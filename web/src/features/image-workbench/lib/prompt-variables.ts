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

/** 提取正文里的 {变量} 占位符（spec 244）。 */
export function extractPromptVariables(content: string): string[] {
  const matches = content.matchAll(/\{([^{}]+)\}/g)
  const seen = new Set<string>()
  const out: string[] = []
  for (const match of matches) {
    const name = match[1].trim()
    if (name && !seen.has(name)) {
      seen.add(name)
      out.push(name)
    }
  }
  return out
}

/** 用给定变量值替换占位符；未填的占位符保留原样。 */
export function applyPromptVariables(
  content: string,
  values: Record<string, string>
): string {
  return content.replaceAll(/\{([^{}]+)\}/g, (whole, name: string) => {
    const key = name.trim()
    const value = values[key]
    return value && value.trim() ? value : whole
  })
}
