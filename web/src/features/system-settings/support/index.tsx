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
import { SettingsPage } from '@/features/system-settings/components/settings-page'
import {
  getSupportSectionContent,
  getSupportSectionMeta,
} from './section-registry'
import { SUPPORT_DEFAULT_SECTION } from './section-registry.constants'

/** 工单与机器人设置页（spec 315）。 */
export function SupportSettings() {
  return (
    <SettingsPage
      routePath='/_authenticated/system-settings/support/$section'
      settingsArea='support'
      defaultSettings={{}}
      defaultSection={SUPPORT_DEFAULT_SECTION}
      getSectionContent={getSupportSectionContent}
      getSectionMeta={getSupportSectionMeta}
      loadingMessage='Loading support settings...'
    />
  )
}
