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
import { describe, expect, it, test } from 'vitest'

import type { NavGroup } from '@/components/layout/types'

import { applySidebarStructure, countSidebarItems } from '../structure'

const defaults: NavGroup[] = [
  {
    id: 'general',
    title: 'General',
    items: [
      { id: 'keys', title: 'API Keys', url: '/keys' },
      {
        id: 'logs',
        title: 'Logs',
        items: [{ title: 'Usage Logs', url: '/usage-logs/common' }],
      },
    ],
  },
  {
    id: 'admin',
    title: 'Admin',
    items: [{ id: 'users', title: 'Users', url: '/users' }],
  },
]

describe('applySidebarStructure', () => {
  test('returns defaults when no structure is configured', () => {
    expect(applySidebarStructure(defaults, null)).toBe(defaults)
    expect(applySidebarStructure(defaults, { sections: [] })).toBe(defaults)
  })

  test('configured items replace the matching default item', () => {
    const result = applySidebarStructure(defaults, {
      sections: [
        {
          id: 'general',
          items: [{ id: 'keys', title: '我的密钥', url: '/keys', icon: 'key' }],
        },
      ],
    })
    const general = result.find((g) => g.id === 'general')
    const keys = general?.items.find((i) => 'id' in i && i.id === 'keys')
    expect(keys && 'title' in keys ? keys.title : null).toBe('我的密钥')
  })

  test('default items absent from the config are removed', () => {
    const result = applySidebarStructure(defaults, {
      sections: [
        {
          id: 'general',
          items: [{ id: 'keys', title: 'API Keys', url: '/keys' }],
        },
      ],
    })
    const general = result.find((g) => g.id === 'general')
    // 配置里没出现的默认项应被删除（不再回补）
    expect(general?.items.some((i) => 'id' in i && i.id === 'logs')).toBe(false)
  })

  test('sections without configuration keep their defaults', () => {
    const result = applySidebarStructure(defaults, {
      sections: [{ id: 'general', items: [] }],
    })
    const admin = result.find((g) => g.id === 'admin')
    expect(admin?.items).toHaveLength(1)
  })

  test('translates titles through the provided translator', () => {
    const result = applySidebarStructure(
      defaults,
      {
        sections: [
          {
            id: 'general',
            items: [{ id: 'keys', title: 'API Keys', url: '/keys' }],
          },
        ],
      },
      (key) => (key === 'API Keys' ? '密钥' : key)
    )
    const general = result.find((g) => g.id === 'general')
    const keys = general?.items.find((i) => 'id' in i && i.id === 'keys')
    expect(keys && 'title' in keys ? keys.title : null).toBe('密钥')
  })

  test('parent items keep their sub items and icons', () => {
    const result = applySidebarStructure(defaults, {
      sections: [
        {
          id: 'general',
          items: [
            {
              id: 'media',
              title: 'Media',
              icon: 'image',
              items: [
                {
                  id: 'media-image',
                  title: 'Image',
                  url: '/custom-media/image',
                },
              ],
            },
          ],
        },
      ],
    })
    const general = result.find((g) => g.id === 'general')
    const media = general?.items.find((i) => 'id' in i && i.id === 'media')
    expect(media && 'items' in media ? (media.items?.length ?? 0) : 0).toBe(1)
  })

  test('leaf items without a url are dropped', () => {
    const result = applySidebarStructure(defaults, {
      sections: [
        {
          id: 'general',
          items: [{ id: 'broken', title: 'Broken' }],
        },
      ],
    })
    const general = result.find((g) => g.id === 'general')
    expect(general?.items.some((i) => 'id' in i && i.id === 'broken')).toBe(
      false
    )
  })
})

describe('countSidebarItems', () => {
  test('counts parents and children', () => {
    expect(
      countSidebarItems({
        sections: [
          {
            id: 'general',
            items: [
              {
                id: 'media',
                title: 'Media',
                items: [
                  { id: 'a', title: 'A', url: '/a' },
                  { id: 'b', title: 'B', url: '/b' },
                ],
              },
              { id: 'keys', title: 'Keys', url: '/keys' },
            ],
          },
        ],
      })
    ).toEqual({ parents: 2, children: 2 })
  })
})

describe('saved sidebar structure', () => {
  it('removes retired activity links while retaining other configured activities', () => {
    const groups = applySidebarStructure(
      [{ id: 'personal', title: 'Personal', items: [] }],
      {
        sections: [
          {
            id: 'personal',
            items: [
              {
                id: 'system-activity',
                title: 'System Activity',
                items: [
                  { id: 'ads', title: 'Ad submissions', url: '/ads' },
                  {
                    id: 'custom-coupon',
                    title: 'Coupons',
                    url: '/coupons?source=nav',
                  },
                  {
                    id: 'questionnaires',
                    title: 'Questionnaires',
                    url: '/questionnaires',
                  },
                ],
              },
            ],
          },
        ],
      }
    )

    expect(groups[0].items).toHaveLength(1)
    expect(groups[0].items[0].items?.map((item) => item.url)).toEqual([
      '/questionnaires',
    ])
  })

  it('removes retired admin and billing links while retaining sponsorship and redemption', () => {
    const groups = applySidebarStructure(
      [{ id: 'admin', title: 'Admin', items: [] }],
      {
        sections: [
          {
            id: 'admin',
            items: [
              { id: 'ads-review', title: 'Ad review', url: '/ads/review' },
              {
                id: 'custom-billing',
                title: 'Coupons',
                url: '/system-settings/billing/coupons',
              },
              {
                id: 'sponsor',
                title: 'Sponsor management',
                url: '/system-settings/billing/sponsor',
              },
              { id: 'redemption', title: 'Redemption', url: '/redemption' },
            ],
          },
        ],
      }
    )

    expect(groups[0].items.map((item) => item.url)).toEqual([
      '/system-settings/billing/sponsor',
      '/redemption',
    ])
  })

  it('removes retired injection center and media processing entries from saved layouts', () => {
    const groups = applySidebarStructure(
      [{ id: 'general', title: 'General', items: [] }],
      {
        sections: [
          {
            id: 'general',
            items: [
              { id: 'keys', title: 'API Keys', url: '/keys' },
              {
                id: 'wild-monkey',
                title: 'Injection Center',
                url: '/inject-center',
              },
              {
                id: 'legacy-inject-admin',
                title: 'Injection admin',
                url: '/wild-monkey/admin',
              },
              {
                id: 'media-processing',
                title: 'Media Processing',
                items: [
                  {
                    id: 'media-workbench',
                    title: 'Image Workbench',
                    url: '/image-generator/workbench',
                  },
                  {
                    id: 'legacy-media',
                    title: 'Legacy video',
                    url: '/image-generator/video',
                  },
                  {
                    id: 'logs-child',
                    title: 'Usage Logs',
                    url: '/usage-logs/common',
                  },
                ],
              },
            ],
          },
        ],
      }
    )

    expect(groups[0].items.map((item) => item.id)).toEqual(['keys'])
  })
})
