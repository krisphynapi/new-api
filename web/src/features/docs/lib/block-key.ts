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
import type { DocBlock } from '../types'

/** 由内容派生稳定的 React key，避免使用数组下标。 */
export function docBlockKey(block: DocBlock): string {
  switch (block.kind) {
    case 'text':
      return `text:${block.text.slice(0, 32)}`
    case 'list':
      return `list:${block.items[0] ?? ''}`
    case 'code':
      return `code:${block.filename ?? block.language}:${block.code.slice(0, 24)}`
    case 'callout':
      return `callout:${block.title}`
    case 'table':
      return `table:${block.columns.join('|')}:${block.rows[0]?.join('|') ?? ''}`
    case 'params':
      return `params:${block.rows[0]?.name ?? ''}`
    case 'steps':
      return `steps:${block.items[0]?.title ?? ''}`
    case 'faq':
      return `faq:${block.items[0]?.question ?? ''}`
    case 'tabs':
      return `tabs:${block.tabs.map((tab) => tab.id).join('|')}`
    default:
      return 'block'
  }
}
