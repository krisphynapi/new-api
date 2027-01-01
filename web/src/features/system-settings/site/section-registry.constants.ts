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

export const SITE_SECTION_IDS = ['system-info', 'notice', 'header-navigation', 'sidebar-modules'] as const

export type SiteSectionId = (typeof SITE_SECTION_IDS)[number]

export const SITE_SECTION_TITLE_KEYS: Record<SiteSectionId, string> = {
  'system-info': 'System Information',
  'notice': 'System Notice',
  'header-navigation': 'Header navigation',
  'sidebar-modules': 'Sidebar modules',
}

export const SITE_DEFAULT_SECTION: SiteSectionId = 'system-info'

const sectionNav = createSectionNav<SiteSectionId>({
  sections: SITE_SECTION_IDS.map((id) => ({
    id,
    titleKey: SITE_SECTION_TITLE_KEYS[id],
  })),
  basePath: '/system-settings/site',
  urlStyle: 'path',
})

export const getSiteSectionNavItems = sectionNav.getSectionNavItems
export const getSiteSectionNavItemsRaw = sectionNav.getSectionNavItemsRaw
