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
import type { TFunction } from 'i18next'
import { describe, expect, it } from 'vitest'

import { authRegistry } from '../auth/section-registry'
import {
  AUTH_DEFAULT_SECTION,
  AUTH_SECTION_IDS,
  getAuthSectionNavItems,
  getAuthSectionNavItemsRaw,
} from '../auth/section-registry.constants'
import { billingRegistry } from '../billing/section-registry'
import {
  BILLING_DEFAULT_SECTION,
  BILLING_SECTION_IDS,
  getBillingSectionNavItems,
  getBillingSectionNavItemsByIds,
  getBillingSectionNavItemsRaw,
} from '../billing/section-registry.constants'
import { contentRegistry } from '../content/section-registry'
import {
  CONTENT_DEFAULT_SECTION,
  CONTENT_SECTION_IDS,
  getContentSectionNavItems,
  getContentSectionNavItemsRaw,
} from '../content/section-registry.constants'
import { modelsRegistry } from '../models/section-registry'
import {
  getModelsSectionNavItems,
  getModelsSectionNavItemsRaw,
  MODELS_DEFAULT_SECTION,
  MODELS_SECTION_IDS,
} from '../models/section-registry.constants'
import { operationsRegistry } from '../operations/section-registry'
import {
  getOperationsSectionNavItems,
  getOperationsSectionNavItemsRaw,
  OPERATIONS_DEFAULT_SECTION,
  OPERATIONS_SECTION_IDS,
} from '../operations/section-registry.constants'
import { registry as policyRegistry } from '../request-policies/section-registry'
import {
  getPolicySectionNavItems,
  getPolicySectionNavItemsRaw,
  POLICY_SECTION_IDS,
} from '../request-policies/section-registry.constants'
import { securityRegistry } from '../security/section-registry'
import {
  getSecuritySectionNavItems,
  getSecuritySectionNavItemsRaw,
  SECURITY_DEFAULT_SECTION,
  SECURITY_SECTION_IDS,
} from '../security/section-registry.constants'
import { siteRegistry } from '../site/section-registry'
import {
  getSiteSectionNavItems,
  getSiteSectionNavItemsRaw,
  SITE_DEFAULT_SECTION,
  SITE_SECTION_IDS,
} from '../site/section-registry.constants'
import { supportRegistry } from '../support/section-registry'
import {
  getSupportSectionNavItems,
  getSupportSectionNavItemsRaw,
  SUPPORT_DEFAULT_SECTION,
  SUPPORT_SECTION_IDS,
} from '../support/section-registry.constants'

const t = ((key: string) => key) as unknown as TFunction

type RegistryShape = {
  sectionIds: readonly string[]
  defaultSection: string
  getSectionNavItems: (t: TFunction) => unknown
  getSectionNavItemsRaw: () => unknown
}

type Case = {
  name: string
  ids: readonly string[]
  defaultSection?: string
  nav: (t: TFunction) => unknown
  raw: () => unknown
  registry: RegistryShape
}

const cases: Case[] = [
  { name: 'auth', ids: AUTH_SECTION_IDS, defaultSection: AUTH_DEFAULT_SECTION, nav: getAuthSectionNavItems, raw: getAuthSectionNavItemsRaw, registry: authRegistry },
  { name: 'billing', ids: BILLING_SECTION_IDS, defaultSection: BILLING_DEFAULT_SECTION, nav: getBillingSectionNavItems, raw: getBillingSectionNavItemsRaw, registry: billingRegistry },
  { name: 'content', ids: CONTENT_SECTION_IDS, defaultSection: CONTENT_DEFAULT_SECTION, nav: getContentSectionNavItems, raw: getContentSectionNavItemsRaw, registry: contentRegistry },
  { name: 'models', ids: MODELS_SECTION_IDS, defaultSection: MODELS_DEFAULT_SECTION, nav: getModelsSectionNavItems, raw: getModelsSectionNavItemsRaw, registry: modelsRegistry },
  { name: 'operations', ids: OPERATIONS_SECTION_IDS, defaultSection: OPERATIONS_DEFAULT_SECTION, nav: getOperationsSectionNavItems, raw: getOperationsSectionNavItemsRaw, registry: operationsRegistry },
  { name: 'request-policies', ids: POLICY_SECTION_IDS, nav: getPolicySectionNavItems, raw: getPolicySectionNavItemsRaw, registry: policyRegistry },
  { name: 'security', ids: SECURITY_SECTION_IDS, defaultSection: SECURITY_DEFAULT_SECTION, nav: getSecuritySectionNavItems, raw: getSecuritySectionNavItemsRaw, registry: securityRegistry },
  { name: 'site', ids: SITE_SECTION_IDS, defaultSection: SITE_DEFAULT_SECTION, nav: getSiteSectionNavItems, raw: getSiteSectionNavItemsRaw, registry: siteRegistry },
  { name: 'support', ids: SUPPORT_SECTION_IDS, defaultSection: SUPPORT_DEFAULT_SECTION, nav: getSupportSectionNavItems, raw: getSupportSectionNavItemsRaw, registry: supportRegistry },
]

describe('system settings navigation metadata matches section registries', () => {
  for (const item of cases) {
    it(item.name, () => {
      expect(item.ids).toEqual(item.registry.sectionIds)
      if (item.defaultSection) {
        expect(item.defaultSection).toBe(item.registry.defaultSection)
      }
      expect(item.raw()).toEqual(item.registry.getSectionNavItemsRaw())
      expect(item.nav(t)).toEqual(item.registry.getSectionNavItems(t))
    })
  }

  it('billing subset navigation matches the registry', () => {
    expect(
      getBillingSectionNavItemsByIds(t, ['quota', 'currency'])
    ).toEqual(
      billingRegistry.getSectionNavItemsByIds(t, ['quota', 'currency'])
    )
  })
})
