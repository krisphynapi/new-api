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
import { useNavigate, useSearch } from '@tanstack/react-router'
import { ReceiptText, Settings, Store, Tag } from 'lucide-react'
import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'

import { Badge } from '@/components/ui/badge'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { hasPermission } from '@/lib/admin-permissions'
import { ROLE } from '@/lib/roles'
import { useAuthStore } from '@/stores/auth-store'

import './market-white.css'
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
  const canAdmin =
    Boolean(user && user.role >= ROLE.ADMIN) ||
    hasPermission(user, 'market', 'read')
  const inbox = useMarketInboxSummary(Boolean(user))
  const unread = inbox.data?.total ?? 0
  const adminUnread = inbox.data?.admin ?? 0
  const [tab, setTab] = useState<MarketTab>('browse')
  const search = useSearch({ strict: false }) as { stock?: string }
  const includeSoldOut = search.stock === 'all'
  const setIncludeSoldOut = (next: boolean) => {
    void navigate({
      to: '/market',
      search: (prev) => ({ ...prev, stock: next ? 'all' : undefined }),
      replace: true,
    })
  }

  useEffect(() => {
    const previous = document.title
    document.title = '商品市场 · Krisphyn API'
    return () => {
      document.title = previous
    }
  }, [])

  return (
    <div className='mw-market-shell mw-market-page'>
      {tab === 'browse' ? (
      <section className='mw-market-hero'>
        <div className='mw-market-hero-copy'>
          <span className='mw-market-kicker'>
            KRISPHYN MARKET / DIGITAL GOODS
          </span>
          <h1>
            数字商品市场，
            <br />
            <span>官方与用户好物都在这里。</span>
          </h1>
          <p>
            保留用户上传与卖家中心，余额与独立商城互通；支付后即发，售后有据可查。
          </p>
          <div className='mw-market-hero-pills' aria-hidden='true'>
            <span>官方自营</span>
            <span>用户上传</span>
            <span>余额共享</span>
          </div>
        </div>
        <div className='mw-market-hero-orbit' aria-hidden='true'>
          <span className='mw-market-orbit-ring mw-market-orbit-ring--a' />
          <span className='mw-market-orbit-ring mw-market-orbit-ring--b' />
          <span className='mw-market-orbit-core'>K</span>
          <span className='mw-market-orbit-dot mw-market-orbit-dot--a' />
          <span className='mw-market-orbit-dot mw-market-orbit-dot--b' />
          <span className='mw-market-orbit-label'>MARKET / 2026</span>
        </div>
      </section>
      ) : null}

      <Tabs
        value={tab}
        onValueChange={(value) => setTab(value as MarketTab)}
        className='mw-market-tabs gap-4'
      >
        <div className='mw-market-tabs-bar'>
          <TabsList
            aria-label={t('Market')}
            className='mw-market-tablist max-w-full flex-wrap justify-start group-data-horizontal/tabs:h-auto'
          >
            <TabsTrigger value='browse' className='mw-market-tab sm:px-3'>
              <Store aria-hidden='true' className='hidden sm:block' />
              {t('All products')}
              <TabCount value={unread} />
            </TabsTrigger>
            <TabsTrigger value='orders' className='mw-market-tab sm:px-3'>
              <ReceiptText aria-hidden='true' className='hidden sm:block' />
              {t('My orders')}
            </TabsTrigger>
            <TabsTrigger value='sell' className='mw-market-tab sm:px-3'>
              <Tag aria-hidden='true' className='hidden sm:block' />
              {t('Sell')}
            </TabsTrigger>
            {canAdmin ? (
              <TabsTrigger value='admin' className='mw-market-tab sm:px-3'>
                <Settings aria-hidden='true' className='hidden sm:block' />
                {t('Admin')}
                <TabCount value={adminUnread} />
              </TabsTrigger>
            ) : null}
          </TabsList>
        </div>

        <TabsContent value='browse' className='mw-market-tab-content'>
          <ProductGrid
            onOpen={(id) => void navigate({ to: `/market/p/${id}` })}
            includeSoldOut={includeSoldOut}
            onIncludeSoldOutChange={setIncludeSoldOut}
          />
        </TabsContent>
        <TabsContent value='orders' className='mw-market-tab-content'>
          <OrdersPanel />
        </TabsContent>
        <TabsContent value='sell' className='mw-market-tab-content'>
          <SellerPanel
            onOpenAdmin={canAdmin ? () => setTab('admin') : undefined}
          />
        </TabsContent>
        {canAdmin ? (
          <TabsContent value='admin' className='mw-market-tab-content'>
            <AdminPanel />
          </TabsContent>
        ) : null}
      </Tabs>
    </div>
  )
}