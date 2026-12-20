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
import { RefreshCw, Users, Wallet, WalletCards } from 'lucide-react'
import { useTranslation } from 'react-i18next'

import { ErrorState } from '@/components/error-state'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { IconBadge, type IconBadgeTone } from '@/components/ui/icon-badge'
import { Skeleton } from '@/components/ui/skeleton'
import { formatNumber, formatQuota } from '@/lib/format'

import { useCommerceBalanceSummary } from '../api'

/**
 * 站内剩余额度：把「平台还欠用户多少」放在商品与支付页顶部。
 * 钱包余额与未用完的订阅额度分开统计、分开显示，仅统计启用中的非管理员用户。
 */
export function BalanceSummaryCards() {
  const { t } = useTranslation()
  const query = useCommerceBalanceSummary(true)
  const data = query.data

  if (query.isError && !data) {
    return (
      <Card className='gap-0 overflow-hidden py-0'>
        <ErrorState
          className='min-h-0 py-8'
          title={t('Failed to load balance summary')}
          description={t(
            'Wallet balance and subscription remaining quota are unavailable right now.'
          )}
          onRetry={() => void query.refetch()}
        />
      </Card>
    )
  }

  const loading = query.isLoading && !data
  const stats: {
    key: string
    label: string
    value: string
    description: string
    icon: typeof Wallet
    tone: IconBadgeTone
  }[] = [
    {
      key: 'wallet',
      label: t('User wallet balance'),
      value: loading ? '--' : formatQuota(data?.wallet_quota ?? 0),
      description: t('Total wallet balance of enabled non-admin users'),
      icon: Wallet,
      tone: 'success',
    },
    {
      key: 'subscription',
      label: t('Subscription remaining quota'),
      value: loading
        ? '--'
        : formatQuota(data?.active_subscription_remaining_quota ?? 0),
      description: t('Unused quota in active, non-expired subscriptions'),
      icon: WalletCards,
      tone: 'info',
    },
    {
      key: 'users',
      label: t('Enabled non-admin users'),
      value: loading ? '--' : formatNumber(data?.user_count ?? 0),
      description: t('Users counted in the wallet balance'),
      icon: Users,
      tone: 'chart-3',
    },
  ]

  return (
    <Card
      className='gap-0 overflow-hidden py-0'
      aria-label={t('Site remaining quota')}
    >
      <div className='flex flex-col gap-3 p-3 sm:flex-row sm:items-center sm:justify-between sm:gap-4 sm:p-5'>
        <div className='min-w-0'>
          <h2 className='text-base font-semibold tracking-tight sm:text-lg'>
            {t('Site remaining quota')}
          </h2>
          <p className='text-muted-foreground text-xs sm:text-sm'>
            {t('Quota still owed to enabled non-admin users on this site')}
          </p>
        </div>
        <Button
          type='button'
          variant='outline'
          size='sm'
          disabled={query.isFetching}
          onClick={() => void query.refetch()}
        >
          <RefreshCw
            className={query.isFetching ? 'animate-spin' : undefined}
            aria-hidden='true'
          />
          {t('Refresh')}
        </Button>
      </div>
      <div className='divide-border/60 grid grid-cols-1 divide-y border-t sm:grid-cols-3 sm:divide-x sm:divide-y-0'>
        {stats.map((item) => (
          <div key={item.key} className='min-w-0 px-3 py-3 sm:px-5 sm:py-4'>
            <div className='flex items-center gap-2'>
              <IconBadge tone={item.tone} size='stat'>
                <item.icon />
              </IconBadge>
              <div className='text-muted-foreground truncate text-xs font-medium'>
                {item.label}
              </div>
            </div>
            {loading ? (
              <>
                <Skeleton className='mt-2.5 h-6 w-28 sm:h-7' />
                <Skeleton className='mt-2 h-3.5 w-40' />
              </>
            ) : (
              <>
                <div className='text-foreground mt-2 font-mono text-lg font-bold tracking-tight break-all tabular-nums sm:text-2xl'>
                  {item.value}
                </div>
                <div className='text-muted-foreground/60 mt-1 text-xs'>
                  {item.description}
                </div>
              </>
            )}
          </div>
        ))}
      </div>
    </Card>
  )
}
