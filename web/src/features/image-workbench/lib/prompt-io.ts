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

/**
 * 提示词批量导入 / 导出（spec 249）。
 *
 * 导出：纯文本，一行一条（最通用，任何编辑器都能再编辑）。
 * 导入：自动识别两种常见排版 —— 纯文本（一行一条）与 CSV（首行表头）。
 */

/** 导出为纯文本（每行一条）。 */
export function exportPromptsAsText(prompts: string[]): string {
  return prompts
    .map((prompt) => prompt.trim())
    .filter((prompt) => prompt.length > 0)
    .join('\n')
}

/**
 * 从 CSV 解析提示词。
 *
 * 每行的**第一列**是提示词，其余列忽略；首行若是表头则跳过。
 * 引号包裹的字段内部允许出现逗号。
 */
export function parseCsvPrompts(content: string): string[] {
  const rows: string[][] = []
  let row: string[] = []
  let field = ''
  let inQuotes = false

  for (let i = 0; i < content.length; i++) {
    const char = content[i]
    if (inQuotes) {
      if (char === '"') {
        if (content[i + 1] === '"') {
          field += '"'
          i++
          continue
        }
        inQuotes = false
        continue
      }
      field += char
      continue
    }
    if (char === '"') {
      inQuotes = true
      continue
    }
    if (char === ',') {
      row.push(field)
      field = ''
      continue
    }
    if (char === '\n') {
      row.push(field)
      rows.push(row)
      row = []
      field = ''
      continue
    }
    if (char === '\r') {
      continue
    }
    field += char
  }
  if (field.length > 0 || row.length > 0) {
    row.push(field)
    rows.push(row)
  }

  const cleaned = rows
    .map((columns) => (columns[0] ?? '').trim())
    .filter((value) => value.length > 0)

  const header = cleaned[0]?.toLowerCase() ?? ''
  const hasHeader =
    header.includes('prompt') ||
    header.includes('提示词') ||
    header.includes('内容')
  return hasHeader ? cleaned.slice(1) : cleaned
}

/**
 * 解析导入文件内容：CSV 走 CSV 解析，其它按「每行一条 / 空行分块」处理。
 */
export function parseImportedPrompts(
  content: string,
  filename: string
): string[] {
  const lower = filename.toLowerCase()
  if (lower.endsWith('.csv')) {
    return parseCsvPrompts(content)
  }
  return content
    .replaceAll('\r\n', '\n')
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line.length > 0)
}

/** 生成一个随机种子（用于复现同一次生成）。 */
export function randomSeed(): number {
  return Math.floor(Math.random() * 2 ** 31)
}
