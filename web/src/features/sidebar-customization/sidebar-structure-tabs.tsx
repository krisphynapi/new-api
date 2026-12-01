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
// ----------------------------------------------------------------------------
// 侧边栏结构自定义的分范围入口（spec 192）。
//
// 主控制台侧边栏与「系统设置」内层侧边栏分别维护：两套结构存在不同 option，
// 校验命名空间也不同，互不覆盖。
// ----------------------------------------------------------------------------
import { useState, type RefObject } from 'react'
import { useTranslation } from 'react-i18next'

import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs'

import type { SidebarScope } from './api'
import { SidebarStructureEditor } from './sidebar-structure-editor'

type SidebarStructureTabsProps = {
  /** Lets the page-level Save action commit the active structure editor. */
  saveRef?: RefObject<(() => Promise<void>) | null>
}

export function SidebarStructureTabs({ saveRef }: SidebarStructureTabsProps) {
  const { t } = useTranslation()
  const [scope, setScope] = useState<SidebarScope>('main')

  return (
    <div className='space-y-2'>
      <Tabs
        value={scope}
        onValueChange={(value) => setScope(value as SidebarScope)}
      >
        <TabsList className='h-8'>
          <TabsTrigger value='main' className='px-2 text-xs'>
            {t('Main console')}
          </TabsTrigger>
          <TabsTrigger value='system' className='px-2 text-xs'>
            {t('System settings')}
          </TabsTrigger>
        </TabsList>
      </Tabs>
      {/* key 保证切换范围时编辑器重新按新范围加载 */}
      <SidebarStructureEditor
        key={scope}
        scope={scope}
        saveRef={saveRef}
      />
    </div>
  )
}
