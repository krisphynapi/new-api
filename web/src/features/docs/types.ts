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
export type CalloutTone = 'info' | 'tip' | 'warn' | 'danger'

export interface ParamRow {
  name: string
  type: string
  required?: boolean
  description: string
}

export type DocBlock =
  | { kind: 'text'; text: string }
  | { kind: 'list'; ordered?: boolean; items: string[] }
  | {
      kind: 'code'
      language: string
      code: string
      filename?: string
    }
  | { kind: 'callout'; tone: CalloutTone; title: string; text?: string }
  | { kind: 'table'; columns: string[]; rows: string[][]; caption?: string }
  | { kind: 'params'; rows: ParamRow[]; caption?: string }
  | {
      kind: 'tabs'
      tabs: Array<{
        id: string
        label: string
        hint?: string
        blocks: DocBlock[]
      }>
    }
  | {
      kind: 'steps'
      items: Array<{ title: string; text?: string; blocks?: DocBlock[] }>
    }
  | { kind: 'faq'; items: Array<{ question: string; answer: string }> }

export type DocIconName =
  | 'rocket'
  | 'terminal'
  | 'wrench'
  | 'sliders'
  | 'bug'
  | 'wallet'
  | 'gauge'
  | 'image'
  | 'video'
  | 'help'

export interface DocSection {
  id: string
  icon: DocIconName
  title: string
  summary?: string
  blocks: DocBlock[]
}

export interface DocContent {
  title: string
  subtitle: string
  quickInfo: {
    baseUrlLabel: string
    baseUrlHint: string
    keyLabel: string
    keyHint: string
    modelLabel: string
    modelHint: string
  }
  sections: DocSection[]
}
