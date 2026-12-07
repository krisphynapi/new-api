/*
Copyright (C) 2023-2026 QuantumNous

This program is free software: you can redistribute it and/or modify
it under the terms of the GNU Affero General Public License as
published by the Free Software Foundation, either version 3 of the
License, or (at your option) any later version.

This program is distributed in the hope that it will be useful, but
WITHOUT ANY WARRANTY; without even the implied warranty of
MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE. See the
GNU Affero General Public License for more details.

You should have received a copy of the GNU Affero General Public License
along with this program. If not, see <https://www.gnu.org/licenses/>.

For commercial licensing, please contact support@quantumnous.com
*/
import { ReceiptText, Settings, Store, Tag } from 'lucide-react'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useNavigate } from '@tanstack/react-router'

import { SectionPageLayout } from '@/components/layout'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { hasPermission } from '@/lib/admin-permissions'
import { useAuthStore } from '@/stores/auth-store'

import './market.css'

import { AdminPanel } from './components/admin-panel'
import { OrdersPanel } from './components/orders-panel'
import { ProductGrid } from './components/product-grid'
import { SellerPanel } from './components/seller-panel'

type MarketTab = 'browse' | 'orders' | 'sell' | 'admin'

export function MarketPage() {
  const { t } = useTranslation()
  const navigate = useNavigate()
  const user = useAuthStore((state) => state.auth.user)
  const canAdmin = hasPermission(user, 'market', 'read')
  const [tab, setTab] = useState<MarketTab>('browse')

  return (
    <SectionPageLayout>
      <SectionPageLayout.Title>{t('Market')}</SectionPageLayout.Title>
      <SectionPageLayout.Content>
        <Tabs
          value={tab}
          onValueChange={(value) => setTab(value as MarketTab)}
          className='gap-3'
        >
          <TabsList className='group-data-horizontal/tabs:h-auto max-w-full flex-wrap justify-start'>
            <TabsTrigger value='browse' className='gap-1.5 px-3'>
              <Store className='size-4' />
              {t('Market')}
            </TabsTrigger>
            <TabsTrigger value='orders' className='gap-1.5 px-3'>
              <ReceiptText className='size-4' />
              {t('My orders')}
            </TabsTrigger>
            <TabsTrigger value='sell' className='gap-1.5 px-3'>
              <Tag className='size-4' />
              {t('Sell here')}
            </TabsTrigger>
            {canAdmin ? (
              <TabsTrigger value='admin' className='gap-1.5 px-3'>
                <Settings className='size-4' />
                {t('Admin')}
              </TabsTrigger>
            ) : null}
          </TabsList>

          <TabsContent value='browse'>
            <ProductGrid onOpen={(id) => void navigate({ to: `/market/p/${id}` })} />
          </TabsContent>
          <TabsContent value='orders'>
            <OrdersPanel />
          </TabsContent>
          <TabsContent value='sell'>
            <SellerPanel />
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
