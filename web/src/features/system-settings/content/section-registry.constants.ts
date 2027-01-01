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

import { createSectionNav } from '../utils/section-registry'

export const CONTENT_SECTION_IDS = ['rankings', 'dashboard', 'announcements', 'api-info', 'faq', 'uptime-kuma', 'recharge', 'chat', 'drawing', 'referral-declaration'] as const

export type ContentSectionId = (typeof CONTENT_SECTION_IDS)[number]

export const CONTENT_SECTION_TITLE_KEYS: Record<ContentSectionId, string> = {
  'rankings': 'Ranking boards',
  'dashboard': 'Data Dashboard',
  'announcements': 'Announcements',
  'api-info': 'API Addresses',
  'faq': 'FAQ',
  'uptime-kuma': 'Uptime Kuma',
  'recharge': 'Recharge Notice',
  'chat': 'Chat Presets',
  'drawing': 'Drawing',
  'referral-declaration': 'Referral Declaration',
}

export const CONTENT_DEFAULT_SECTION: ContentSectionId = 'dashboard'

const sectionNav = createSectionNav<ContentSectionId>({
  sections: CONTENT_SECTION_IDS.map((id) => ({
    id,
    titleKey: CONTENT_SECTION_TITLE_KEYS[id],
  })),
  basePath: '/system-settings/content',
  urlStyle: 'path',
})

export const getContentSectionNavItems = sectionNav.getSectionNavItems
export const getContentSectionNavItemsRaw = sectionNav.getSectionNavItemsRaw
