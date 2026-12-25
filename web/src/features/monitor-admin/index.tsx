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
import { Gauge } from 'lucide-react'
// ----------------------------------------------------------------------------
// 状态管理（管理员 / root）：模型状态页的分组显示、阈值、颜色与分组探针外观。
// 侧边栏「模型管理 → 状态管理」进入本页。
// 保存按钮通过 SettingsPageProvider 注入到页面右上角，与原始项目页面一致。
// ----------------------------------------------------------------------------
import { useState } from 'react'
import { useTranslation } from 'react-i18next'

import { SectionPageLayout } from '@/components/layout'
import { IconBadge } from '@/components/ui/icon-badge'
import { SettingsPageProvider } from '@/features/system-settings/components/settings-page-context'
import { ModelMonitorSettingsSection } from '@/features/system-settings/operations/model-monitor-settings-section'
import { hasPermission } from '@/lib/admin-permissions'
import { useAuthStore } from '@/stores/auth-store'

export function MonitorAdmin() {
  const { t } = useTranslation()
  const currentUser = useAuthStore((state) => state.auth.user)
  const canReadModels = hasPermission(currentUser, 'model', 'read')
  const canWriteModels = hasPermission(currentUser, 'settings_models', 'write')
  const [actionsContainer, setActionsContainer] =
    useState<HTMLDivElement | null>(null)

  return (
    <SettingsPageProvider
      actionsContainer={actionsContainer}
      settingsArea='models'
      section='global'
      canWriteOverride={canWriteModels}
    >
      <SectionPageLayout>
        <SectionPageLayout.Title>
          <div className='flex items-center gap-2'>
            <IconBadge tone='chart-1' size='sm'>
              <Gauge />
            </IconBadge>
            <span>{t('Status Management')}</span>
          </div>
        </SectionPageLayout.Title>
        <SectionPageLayout.Actions>
          <div
            ref={setActionsContainer}
            className='flex flex-wrap items-center justify-end gap-2'
          />
        </SectionPageLayout.Actions>
        <SectionPageLayout.Content>
          {canReadModels && (
            <ModelMonitorSettingsSection readOnly={!canWriteModels} />
          )}
        </SectionPageLayout.Content>
      </SectionPageLayout>
    </SettingsPageProvider>
  )
}
