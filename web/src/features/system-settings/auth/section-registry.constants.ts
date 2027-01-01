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

export const AUTH_SECTION_IDS = ['basic-auth', 'oauth', 'passkey', 'custom-oauth'] as const

export type AuthSectionId = (typeof AUTH_SECTION_IDS)[number]

export const AUTH_SECTION_TITLE_KEYS: Record<AuthSectionId, string> = {
  'basic-auth': 'Basic Authentication',
  'oauth': 'OAuth Integrations',
  'passkey': 'Passkey Authentication',
  'custom-oauth': 'Custom OAuth',
}

export const AUTH_DEFAULT_SECTION: AuthSectionId = 'basic-auth'

const sectionNav = createSectionNav<AuthSectionId>({
  sections: AUTH_SECTION_IDS.map((id) => ({
    id,
    titleKey: AUTH_SECTION_TITLE_KEYS[id],
  })),
  basePath: '/system-settings/auth',
  urlStyle: 'path',
})

export const getAuthSectionNavItems = sectionNav.getSectionNavItems
export const getAuthSectionNavItemsRaw = sectionNav.getSectionNavItemsRaw
