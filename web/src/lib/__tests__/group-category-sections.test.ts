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
import { describe, expect, it } from 'vitest'

import {
  buildGroupCategorySections,
  UNCATEGORIZED_SECTION_ID,
} from '../group-category-sections'

describe('buildGroupCategorySections', () => {
  it('orders categories, omits empty ones and collects unassigned groups last', () => {
    const sections = buildGroupCategorySections(
      ['z-claude', 'gpt-a', 'mixed-b', 'mixed-a', 'gpt-b'],
      {
        categories: [
          { id: 'openai', name: 'OpenAI', icon: 'OpenAI' },
          { id: 'anthropic', name: 'Anthropic / Claude', icon: 'Claude.Color' },
          { id: 'empty', name: 'Empty' },
        ],
        assignments: {
          'gpt-a': 'openai',
          'gpt-b': 'openai',
          'z-claude': 'anthropic',
          'mixed-a': 'missing-category',
        },
      },
      'Uncategorized'
    )

    expect(sections.map((section) => section.id)).toEqual([
      'openai',
      'anthropic',
      UNCATEGORIZED_SECTION_ID,
    ])
    expect(sections[0].groups).toEqual(['gpt-a', 'gpt-b'])
    expect(sections[1].groups).toEqual(['z-claude'])
    expect(sections[2]).toMatchObject({
      name: 'Uncategorized',
      groups: ['mixed-a', 'mixed-b'],
    })
  })

  it('falls back to one uncategorized section when no categories are configured', () => {
    const sections = buildGroupCategorySections(
      ['vip', 'default'],
      undefined,
      'Uncategorized'
    )
    expect(sections).toHaveLength(1)
    expect(sections[0]).toMatchObject({
      id: UNCATEGORIZED_SECTION_ID,
      name: 'Uncategorized',
    })
    expect(sections[0].groups).toEqual(['default', 'vip'])
  })
})
