import { useNavigate } from '@tanstack/react-router'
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
import { useState } from 'react'
import { useTranslation } from 'react-i18next'

import { SectionPageLayout } from '@/components/layout'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { hasPermission } from '@/lib/admin-permissions'
import { useAuthStore } from '@/stores/auth-store'

import { useMarketInboxSummary } from './api'
import { AdminPanel } from './components/admin-panel'
import { OrdersPanel } from './components/orders-panel'
import { ProductGrid } from './components/product-grid'
import { SellerPanel } from './components/seller-panel'

type MarketTab = 'browse' | 'orders' | 'sell' | 'admin'

const TAB_TRIGGER_CLASS =
  'group/tab -mb-px h-8 flex-none rounded-none border-0 border-b-2 border-transparent bg-transparent px-0 pb-2 text-xs font-medium text-muted-foreground shadow-none transition-colors after:hidden hover:bg-transparent hover:text-foreground data-active:border-foreground data-active:bg-transparent data-active:text-foreground dark:text-muted-foreground dark:data-active:bg-transparent dark:data-active:text-foreground'

function TabCount(props: { value: number }) {
  if (props.value <= 0) return null
  return (
    <span className='text-muted-foreground ml-0.5 font-mono text-[10px] font-normal tabular-nums'>
      ({props.value > 99 ? '99+' : props.value})
    </span>
  )
}

export function MarketPage() {
  const { t } = useTranslation()
  const navigate = useNavigate()
  const user = useAuthStore((state) => state.auth.user)
  const canAdmin = hasPermission(user, 'market', 'read')
  const inbox = useMarketInboxSummary(Boolean(user))
  const unread = inbox.data?.total ?? 0
  const adminUnread = inbox.data?.admin ?? 0
  const [tab, setTab] = useState<MarketTab>('browse')

  return (
    <SectionPageLayout>
      <SectionPageLayout.Title>{t('Market')}</SectionPageLayout.Title>
      <SectionPageLayout.Content>
        <Tabs
          value={tab}
          onValueChange={(value) => setTab(value as MarketTab)}
          className='gap-4'
        >
          <TabsList
            variant='line'
            className='h-auto w-full justify-start gap-5 overflow-x-auto rounded-none border-b bg-transparent p-0'
          >
            <TabsTrigger value='browse' className={TAB_TRIGGER_CLASS}>
              {t('All products')}
              <TabCount value={unread} />
            </TabsTrigger>
            <TabsTrigger value='orders' className={TAB_TRIGGER_CLASS}>
              {t('My orders')}
            </TabsTrigger>
            <TabsTrigger value='sell' className={TAB_TRIGGER_CLASS}>
              {t('Sell')}
            </TabsTrigger>
            {canAdmin ? (
              <TabsTrigger value='admin' className={TAB_TRIGGER_CLASS}>
                {t('Admin')}
                <TabCount value={adminUnread} />
              </TabsTrigger>
            ) : null}
          </TabsList>

          <TabsContent value='browse'>
            <ProductGrid
              onOpen={(id) => void navigate({ to: `/market/p/${id}` })}
            />
          </TabsContent>
          <TabsContent value='orders'>
            <OrdersPanel />
          </TabsContent>
          <TabsContent value='sell'>
            <SellerPanel
              onOpenAdmin={canAdmin ? () => setTab('admin') : undefined}
            />
          </TabsContent>
          {canAdmin ? (
            <TabsContent value='admin'>
              <AdminPanel />
            </TabsContent>
          ) : null}
        </Tabs>
      </SectionPageLayout.Content>
    </SectionPageLayout>
  )
}
