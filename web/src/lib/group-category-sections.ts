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
import {
  defaultGroupCategorySetting,
  type GroupCategorySetting,
} from '@/lib/group-categories'

export const UNCATEGORIZED_SECTION_ID = '__uncategorized__'

export type GroupCategorySection = {
  id: string
  name: string
  icon?: string
  groups: string[]
}

export function sortGroupNames(groups: readonly string[]): string[] {
  return [...groups].sort((left, right) =>
    left.localeCompare(right, 'zh-Hans-CN-u-co-pinyin', {
      sensitivity: 'base',
      numeric: true,
    })
  )
}

/**
 * Assigns groups to the configured category order. Categories without any
 * visible groups are omitted, and remaining groups fall into one trailing
 * uncategorized section so no available group becomes unreachable.
 */
export function buildGroupCategorySections(
  groups: readonly string[],
  setting: GroupCategorySetting | undefined,
  uncategorizedLabel: string
): GroupCategorySection[] {
  const config = setting ?? defaultGroupCategorySetting()
  const uniqueGroups = [...new Set(groups)]
  const validCategoryIds = new Set(
    config.categories.map((category) => category.id)
  )
  const assigned = new Set<string>()
  const sections: GroupCategorySection[] = []

  for (const category of config.categories) {
    const categoryGroups = uniqueGroups.filter((group) => {
      if (config.assignments[group] !== category.id) return false
      assigned.add(group)
      return true
    })
    if (categoryGroups.length === 0) continue
    sections.push({
      id: category.id,
      name: category.name,
      icon: category.icon,
      groups: sortGroupNames(categoryGroups),
    })
  }

  const uncategorized = uniqueGroups.filter((group) => {
    if (assigned.has(group)) return false
    const assignedId = config.assignments[group]
    return !assignedId || !validCategoryIds.has(assignedId)
  })
  if (uncategorized.length > 0) {
    sections.push({
      id: UNCATEGORIZED_SECTION_ID,
      name: uncategorizedLabel,
      groups: sortGroupNames(uncategorized),
    })
  }

  return sections
}
