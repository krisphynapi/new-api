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
import { useTranslation } from 'react-i18next'

import { SectionPageLayout } from '@/components/layout'
import { QQBindingOverview } from '@/features/qq-bind/overview-card'
import { Users } from '@/features/users'
import { hasPermission } from '@/lib/admin-permissions'
import { useAuthStore } from '@/stores/auth-store'

import { UserInsightsRisk } from './insights'

export type UserCenterTab = 'users' | 'insights'

type UserCenterProps = {
  /** 兼容旧链接 ?tab=：现在不再切换视图，只用于把页面滚动到对应区块。 */
  tab?: UserCenterTab
  onTabChange?: (tab: UserCenterTab) => void
}

/**
 * 用户中心 —— 单页卡片流。
 *
 * 旧版顶部有「账号管理 / 洞察与风控」两个切换，来回跳且手机端挤：
 * 现在改成一页自上而下：① 概览与增长  ② 访问控制（access_v2 卡片）
 * ③ 账号列表。三块都用项目原生 Card 风格，窄屏自然堆叠、不再折行错位。
 *
 * 权限：没有 user.read 就不渲染账号列表；没有 risk.read / user_stats.read
 * 就不渲染洞察与访问控制。旧 ?tab= 链接仍可打开，只是不再隐藏其它区块。
 */
export function UserCenter(_props: UserCenterProps) {
  const { t } = useTranslation()
  const currentUser = useAuthStore((state) => state.auth.user)

  const canReadUsers = hasPermission(currentUser, 'user', 'read')
  const canReadQQ = hasPermission(currentUser, 'qq_binding', 'read')
  const canReadInsights =
    hasPermission(currentUser, 'risk', 'read') ||
    hasPermission(currentUser, 'user_stats', 'read')

  if (!canReadUsers && !canReadInsights) {
    return (
      <SectionPageLayout>
        <SectionPageLayout.Title>{t('Users')}</SectionPageLayout.Title>
        <SectionPageLayout.Content>
          <div className='text-muted-foreground flex min-h-40 items-center justify-center text-sm'>
            {t('You do not have permission to perform this action.')}
          </div>
        </SectionPageLayout.Content>
      </SectionPageLayout>
    )
  }

  return (
    <SectionPageLayout>
      <SectionPageLayout.Title>{t('Users')}</SectionPageLayout.Title>
      <SectionPageLayout.Content>
        {/* 单列卡片流：手机端不再有两层 Tab 抢宽，卡片自带圆角与留白 */}
        <div className='mx-auto flex w-full max-w-7xl flex-col gap-4'>
          {canReadInsights ? <UserInsightsRisk /> : null}
          {canReadQQ ? <QQBindingOverview /> : null}
          {canReadUsers ? <Users /> : null}
        </div>
      </SectionPageLayout.Content>
    </SectionPageLayout>
  )
}
