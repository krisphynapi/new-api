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
import type { ReactNode } from 'react'

/**
 * Section definition for settings pages
 */
export type SectionDefinition<
  TSettings,
  TExtraArgs extends unknown[] = [],
  TSectionId extends string = string,
> = {
  id: TSectionId
  titleKey: string
  build: (settings: TSettings, ...extraArgs: TExtraArgs) => ReactNode
}

/**
 * Section registry configuration
 */
export type SectionRegistryConfig<
  TSectionId extends string,
  TSettings,
  TExtraArgs extends unknown[] = [],
> = {
  sections: readonly SectionDefinition<TSettings, TExtraArgs, TSectionId>[]
  defaultSection: TSectionId
  basePath: string
  /** 'query' = `${basePath}?section=${id}`, 'path' = `${basePath}/${id}` */
  urlStyle?: 'query' | 'path'
}

/**
 * Pure sidebar navigation helper for a set of settings sections. It only
 * depends on section ids and title keys, so navigation metadata modules can
 * stay free of component imports and out of the initial bundle.
 */
export function createSectionNav<TSectionId extends string>(config: {
  sections: readonly { id: TSectionId; titleKey: string }[]
  basePath: string
  /** 'query' = `${basePath}?section=${id}`, 'path' = `${basePath}/${id}` */
  urlStyle?: 'query' | 'path'
}) {
  const { sections, basePath, urlStyle = 'query' } = config

  function navUrl(id: string) {
    return urlStyle === 'path' ? `${basePath}/${id}` : `${basePath}?section=${id}`
  }

  function getSectionNavItems(
    t: TFunction,
    badges?: Partial<Record<TSectionId, string>>
  ) {
    return sections.map((section) => ({
      title: t(section.titleKey),
      url: navUrl(section.id),
      badge: badges?.[section.id],
    }))
  }

  function getSectionNavItemsByIds(
    t: TFunction,
    ids: readonly string[],
    badges?: Partial<Record<TSectionId, string>>
  ) {
    const wanted = new Set(ids)
    return sections
      .filter((section) => wanted.has(section.id))
      .map((section) => ({
        title: t(section.titleKey),
        url: navUrl(section.id),
        badge: badges?.[section.id],
      }))
  }

  function getSectionNavItemsRaw() {
    return sections.map((section) => ({
      titleKey: section.titleKey,
      url: navUrl(section.id),
    }))
  }

  return { getSectionNavItems, getSectionNavItemsByIds, getSectionNavItemsRaw }
}

/**
 * Create a section registry with helper functions
 */
export function createSectionRegistry<
  TSectionId extends string,
  TSettings,
  TExtraArgs extends unknown[] = [],
>(config: SectionRegistryConfig<TSectionId, TSettings, TExtraArgs>) {
  const { sections, defaultSection, basePath, urlStyle = 'query' } = config

  type SectionId = TSectionId

  const sectionIds = sections.map((section) => section.id) as [
    SectionId,
    ...SectionId[],
  ]

  const sectionNav = createSectionNav<SectionId>({
    sections,
    basePath,
    urlStyle,
  })

  /**
   * Get section content by section ID
   */
  function getSectionContent(
    sectionId: SectionId,
    settings: TSettings,
    ...extraArgs: TExtraArgs
  ) {
    return getSectionMeta(sectionId).build(settings, ...extraArgs)
  }

  function getSectionMeta(sectionId: SectionId) {
    const section =
      sections.find((item) => item.id === sectionId) ?? sections[0]
    return section
  }

  return {
    sectionIds,
    defaultSection,
    getSectionNavItems: sectionNav.getSectionNavItems,
    getSectionNavItemsByIds: sectionNav.getSectionNavItemsByIds,
    getSectionNavItemsRaw: sectionNav.getSectionNavItemsRaw,
    getSectionContent,
    getSectionMeta,
  }
}
