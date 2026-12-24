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
import { lazy, Suspense } from 'react'
import { useTranslation } from 'react-i18next'

import { CollapsibleCard } from '@/components/collapsible-card'
import { SectionPageLayout } from '@/components/layout'
import { LoadingState } from '@/components/loading-state'
import { Users } from '@/features/users'
import { hasPermission } from '@/lib/admin-permissions'
import { useAuthStore } from '@/stores/auth-store'

const UserInsights = lazy(() => import('./insights'))
const AccessV2Panel = lazy(() =>
  import('@/features/access-v2/components/access-v2-panel').then((m) => ({
    default: m.AccessV2Panel,
  }))
)
const QQBindingOverview = lazy(() =>
  import('@/features/qq-bind/overview-card').then((m) => ({
    default: m.QQBindingOverview,
  }))
)

export type UserCenterTab = 'users' | 'insights' | 'stats'
type UserCenterProps = { tab?: UserCenterTab }

export function UserCenter(props: UserCenterProps) {
  const { t } = useTranslation()
  const currentUser = useAuthStore((state) => state.auth.user)

  const canReadUsers = hasPermission(currentUser, 'user', 'read')
  const canReadQQ = hasPermission(currentUser, 'qq_binding', 'read')
  const canReadStats = hasPermission(currentUser, 'user_stats', 'read')
  const canReadRisk = hasPermission(currentUser, 'risk', 'read')
  const showInsights = props.tab === 'insights' || props.tab === 'stats'
  if (!canReadUsers && !canReadRisk && !canReadStats && !canReadQQ) {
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
        <div className='mx-auto flex w-full max-w-7xl min-w-0 flex-col gap-3'>
          {canReadUsers && <Users />}
          <div
            key={props.tab}
            className={showInsights ? 'order-first space-y-2' : 'space-y-2'}
          >
            {canReadStats && (
              <CollapsibleCard
                title={t('User Statistics')}
                defaultOpen={showInsights || !canReadUsers}
              >
                <Suspense fallback={<LoadingState className='min-h-16' />}>
                  <UserInsights />
                </Suspense>
              </CollapsibleCard>
            )}
            {canReadRisk && (
              <CollapsibleCard
                title={t('Access control console')}
                defaultOpen={!canReadStats && (showInsights || !canReadUsers)}
              >
                <Suspense fallback={<LoadingState className='min-h-16' />}>
                  <AccessV2Panel />
                </Suspense>
              </CollapsibleCard>
            )}
          </div>
          {canReadQQ && (
            <CollapsibleCard
              title={t('QQ Bindings')}
              defaultOpen={!canReadUsers && !canReadStats && !canReadRisk}
            >
              <Suspense fallback={<LoadingState className='min-h-16' />}>
                <QQBindingOverview />
              </Suspense>
            </CollapsibleCard>
          )}
        </div>
      </SectionPageLayout.Content>
    </SectionPageLayout>
  )
}
