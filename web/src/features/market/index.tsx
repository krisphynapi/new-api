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
import { useNavigate } from '@tanstack/react-router'
import { ReceiptText, Settings, Store, Tag } from 'lucide-react'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'

import { SectionPageLayout } from '@/components/layout'
import { Badge } from '@/components/ui/badge'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { hasPermission } from '@/lib/admin-permissions'
import { useAuthStore } from '@/stores/auth-store'

import { useMarketInboxSummary } from './api'
import { AdminPanel } from './components/admin-panel'
import { OrdersPanel } from './components/orders-panel'
import { ProductGrid } from './components/product-grid'
import { SellerPanel } from './components/seller-panel'

type MarketTab = 'browse' | 'orders' | 'sell' | 'admin'

function TabCount(props: { value: number }) {
  if (props.value <= 0) return null
  return (
    <Badge className='h-4 min-w-4 px-1 text-[10px] tabular-nums'>
      {props.value > 99 ? '99+' : props.value}
    </Badge>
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
            aria-label={t('Market')}
            className='max-w-full flex-wrap justify-start group-data-horizontal/tabs:h-auto'
          >
            <TabsTrigger value='browse' className='sm:px-3'>
              <Store aria-hidden='true' className='hidden sm:block' />
              {t('All products')}
              <TabCount value={unread} />
            </TabsTrigger>
            <TabsTrigger value='orders' className='sm:px-3'>
              <ReceiptText aria-hidden='true' className='hidden sm:block' />
              {t('My orders')}
            </TabsTrigger>
            <TabsTrigger value='sell' className='sm:px-3'>
              <Tag aria-hidden='true' className='hidden sm:block' />
              {t('Sell')}
            </TabsTrigger>
            {canAdmin ? (
              <TabsTrigger value='admin' className='sm:px-3'>
                <Settings aria-hidden='true' className='hidden sm:block' />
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
