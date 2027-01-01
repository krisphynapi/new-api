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

export const MODELS_SECTION_IDS = ['global', 'gemini', 'claude', 'grok', 'model-deployment'] as const

export type ModelSectionId = (typeof MODELS_SECTION_IDS)[number]

export const MODELS_SECTION_TITLE_KEYS: Record<ModelSectionId, string> = {
  'global': 'Global Model Configuration',
  'gemini': 'Gemini',
  'claude': 'Claude',
  'grok': 'Grok',
  'model-deployment': 'Model Deployment',
}

export const MODELS_DEFAULT_SECTION: ModelSectionId = 'global'

const sectionNav = createSectionNav<ModelSectionId>({
  sections: MODELS_SECTION_IDS.map((id) => ({
    id,
    titleKey: MODELS_SECTION_TITLE_KEYS[id],
  })),
  basePath: '/system-settings/models',
  urlStyle: 'path',
})

export const getModelsSectionNavItems = sectionNav.getSectionNavItems
export const getModelsSectionNavItemsRaw = sectionNav.getSectionNavItemsRaw
