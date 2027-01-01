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
import { createSectionRegistry } from '@/features/system-settings/utils/section-registry'

import { TicketSupportSection } from './ticket-support-section'

/**
 * 工单与机器人设置分组（spec 315）。
 *
 * 这是一个独立分组页面：机器人连接信息与知识库放在同一页，方便站长维护。
 */
const SUPPORT_SECTIONS = [
  {
    id: 'bot',
    titleKey: 'Support bot',
    build: () => <TicketSupportSection />,
  },
] as const

export type SupportSectionId = (typeof SUPPORT_SECTIONS)[number]['id']

export const supportRegistry = createSectionRegistry<
  SupportSectionId,
  Record<string, never>
>({
  sections: SUPPORT_SECTIONS,
  defaultSection: 'bot',
  basePath: '/system-settings/support',
  urlStyle: 'path',
})


export const getSupportSectionContent = supportRegistry.getSectionContent
export const getSupportSectionMeta = supportRegistry.getSectionMeta
