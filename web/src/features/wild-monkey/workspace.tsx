import { useState } from 'react'
import { useTranslation } from 'react-i18next'

import { EmptyState } from '@/components/empty-state'
import { SectionPageLayout } from '@/components/layout'
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { hasPermission } from '@/lib/admin-permissions'
import { useAuthStore } from '@/stores/auth-store'

import { WildMonkey } from './index'
import { WildMonkeyOpsBoard } from './ops-board'

export function WildMonkeyWorkspace(props: { initialView?: string }) {
  const { t } = useTranslation()
  const user = useAuthStore((state) => state.auth.user)
  const canRead = hasPermission(user, 'injection', 'read')
  const [view, setView] = useState(props.initialView ?? 'personal')
  if (props.initialView === 'operations' && !canRead) {
    return (
      <SectionPageLayout>
        <SectionPageLayout.Title>{t('Injection Center')}</SectionPageLayout.Title>
        <SectionPageLayout.Content>
          <EmptyState title={t('No permission')} />
        </SectionPageLayout.Content>
      </SectionPageLayout>
    )
  }
  return (
    <div className='flex min-h-0 flex-1 flex-col'>
      {canRead && (
        <Tabs value={view} onValueChange={setView} className='px-4 pt-3'>
          <TabsList>
            <TabsTrigger value='personal'>{t('Injection Center')}</TabsTrigger>
            <TabsTrigger value='operations'>
              {t('Injection Center Operations')}
            </TabsTrigger>
          </TabsList>
        </Tabs>
      )}
      {canRead && view === 'operations' ? (
        <WildMonkeyOpsBoard />
      ) : (
        <WildMonkey />
      )}
    </div>
  )
}
