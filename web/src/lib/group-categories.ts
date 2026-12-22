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

export type GroupCategory = {
  id: string
  name: string
  icon?: string
}

export type GroupCategorySetting = {
  categories: GroupCategory[]
  assignments: Record<string, string>
}

export const UNCATEGORIZED_CATEGORY_ID = '__uncategorized__'

export const DEFAULT_GROUP_CATEGORIES: GroupCategory[] = [
  { id: 'openai', name: 'OpenAI', icon: 'OpenAI' },
  { id: 'anthropic', name: 'Anthropic / Claude', icon: 'Claude.Color' },
  { id: 'gemini', name: 'Google Gemini', icon: 'Gemini.Color' },
  { id: 'xai', name: 'xAI Grok', icon: 'Grok' },
  { id: 'deepseek', name: 'DeepSeek', icon: 'DeepSeek.Color' },
  { id: 'kimi', name: 'Kimi', icon: 'Kimi.Color' },
  { id: 'cn-mixed', name: '混合国模' },
  { id: 'media', name: '图片 / 视频' },
  { id: 'general', name: '综合 / 福利' },
]

export function defaultGroupCategorySetting(): GroupCategorySetting {
  return {
    categories: DEFAULT_GROUP_CATEGORIES.map((category) => ({ ...category })),
    assignments: {},
  }
}

export const DEFAULT_GROUP_CATEGORIES_JSON = JSON.stringify(
  defaultGroupCategorySetting()
)

function normalizeCategoryList(value: unknown): GroupCategory[] {
  if (!Array.isArray(value)) return []
  const seen = new Set<string>()
  const categories: GroupCategory[] = []
  for (const item of value) {
    if (!item || typeof item !== 'object') continue
    const raw = item as Record<string, unknown>
    const id = typeof raw.id === 'string' ? raw.id.trim() : ''
    const name = typeof raw.name === 'string' ? raw.name.trim() : ''
    const icon = typeof raw.icon === 'string' ? raw.icon.trim() : ''
    if (!id || !name || seen.has(id)) continue
    seen.add(id)
    categories.push(icon ? { id, name, icon } : { id, name })
  }
  return categories
}

function normalizeAssignments(
  value: unknown,
  validCategoryIds: Set<string>
): Record<string, string> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return {}
  const assignments: Record<string, string> = {}
  for (const [rawGroup, rawCategory] of Object.entries(
    value as Record<string, unknown>
  )) {
    const group = rawGroup.trim()
    const categoryId = typeof rawCategory === 'string' ? rawCategory.trim() : ''
    if (!group || !categoryId || !validCategoryIds.has(categoryId)) continue
    assignments[group] = categoryId
  }
  return assignments
}

export function parseGroupCategorySetting(
  raw: unknown,
  fallback: GroupCategorySetting = defaultGroupCategorySetting()
): GroupCategorySetting {
  let value: unknown = raw
  if (typeof raw === 'string') {
    const trimmed = raw.trim()
    if (!trimmed) return fallback
    try {
      value = JSON.parse(trimmed)
    } catch {
      return fallback
    }
  }
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return fallback
  }
  const record = value as Record<string, unknown>
  const categories = normalizeCategoryList(record.categories)
  const validIds = new Set(categories.map((category) => category.id))
  return {
    categories,
    assignments: normalizeAssignments(record.assignments, validIds),
  }
}

export function serializeGroupCategorySetting(
  setting: GroupCategorySetting
): string {
  const categories = normalizeCategoryList(setting.categories)
  const validIds = new Set(categories.map((category) => category.id))
  return JSON.stringify(
    {
      categories,
      assignments: normalizeAssignments(setting.assignments, validIds),
    },
    null,
    2
  )
}

export function normalizeGroupCategoryId(value: string): string {
  return value
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, '-')
    .replace(/^[-_]+/, '')
    .slice(0, 40)
}
