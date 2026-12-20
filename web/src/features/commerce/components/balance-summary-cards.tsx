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
import {
  ChevronDown,
  RefreshCw,
  Users,
  Wallet,
  WalletCards,
} from 'lucide-react'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'

import {
  StaticDataTable,
  staticDataTableClassNames as tableStyles,
} from '@/components/data-table'
import { ErrorState } from '@/components/error-state'
import { TableId } from '@/components/table-id'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from '@/components/ui/collapsible'
import { IconBadge, type IconBadgeTone } from '@/components/ui/icon-badge'
import { Skeleton } from '@/components/ui/skeleton'
import { formatNumber, formatQuota } from '@/lib/format'
import { cn } from '@/lib/utils'

import { useCommerceBalanceSummary, type CommerceBalanceHolder } from '../api'

/**
 * 站内剩余额度：把「平台还欠用户多少」放在商品与支付页顶部。
 * 钱包余额与未用完的订阅额度分开统计、分开显示，仅统计启用中的非管理员用户。
 * 底部附「剩余额度最多的用户」排行，按钱包 + 订阅剩余的合计排序。
 */
export function BalanceSummaryCards() {
  const { t } = useTranslation()
  const query = useCommerceBalanceSummary(true)
  const data = query.data
  const [holdersOpen, setHoldersOpen] = useState(true)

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

  const holders: CommerceBalanceHolder[] = data?.top_holders ?? []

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
      <Collapsible
        open={holdersOpen}
        onOpenChange={setHoldersOpen}
        className='border-t'
      >
        <div className='flex items-center justify-between gap-3 px-3 py-2.5 sm:px-5'>
          <div className='min-w-0'>
            <div className='text-sm font-semibold'>
              {t('Top balance holders')}
            </div>
            <div className='text-muted-foreground text-xs'>
              {t('Enabled non-admin users with the most remaining quota')}
            </div>
          </div>
          <CollapsibleTrigger
            render={
              <Button
                type='button'
                variant='ghost'
                size='icon-sm'
                aria-label={
                  holdersOpen
                    ? t('Collapse top balance holders')
                    : t('Expand top balance holders')
                }
              />
            }
          >
            <ChevronDown
              className={cn(
                'size-4 transition-transform duration-200',
                holdersOpen && 'rotate-180'
              )}
              aria-hidden='true'
            />
          </CollapsibleTrigger>
        </div>
        <CollapsibleContent>
          <div className='border-t px-3 py-3 sm:px-5'>
            {loading ? (
              <Skeleton className='h-40 w-full' />
            ) : (
              <HoldersTable holders={holders} />
            )}
          </div>
        </CollapsibleContent>
      </Collapsible>
    </Card>
  )
}

/** 排行表：名次 / 用户 / 钱包余额 / 订阅剩余 / 合计，复用静态表格组件。 */
function HoldersTable(props: { holders: CommerceBalanceHolder[] }) {
  const { t } = useTranslation()
  if (props.holders.length === 0) {
    return (
      <div className='text-muted-foreground flex h-24 items-center justify-center text-xs'>
        {t('No data')}
      </div>
    )
  }
  return (
    <StaticDataTable
      className='rounded-lg'
      tableClassName='text-xs sm:text-sm'
      headerRowClassName={tableStyles.compactHeaderRow}
      data={props.holders}
      getRowKey={(holder) => holder.user_id}
      columns={[
        {
          id: 'rank',
          header: t('Rank'),
          className: tableStyles.compactHeaderCell,
          cellClassName: tableStyles.compactMutedCell,
          cell: (_holder, index) => `#${index + 1}`,
        },
        {
          id: 'user',
          header: t('User'),
          className: tableStyles.compactHeaderCell,
          cellClassName: tableStyles.compactCell,
          cell: (holder) => (
            <div className='flex min-w-0 items-center gap-1.5'>
              <span className='truncate font-medium'>
                {holder.username || `#${holder.user_id}`}
              </span>
              <TableId value={holder.user_id} className='text-xs' />
            </div>
          ),
        },
        {
          id: 'wallet',
          header: t('User wallet balance'),
          className: tableStyles.compactHeaderCellRight,
          cellClassName: tableStyles.compactMutedNumericCell,
          cell: (holder) => formatQuota(holder.wallet_quota),
        },
        {
          id: 'subscription',
          header: t('Subscription remaining quota'),
          className: tableStyles.compactHeaderCellRight,
          cellClassName: tableStyles.compactMutedNumericCell,
          cell: (holder) => formatQuota(holder.subscription_remaining_quota),
        },
        {
          id: 'total',
          header: t('Total remaining quota'),
          className: tableStyles.compactHeaderCellRight,
          cellClassName: tableStyles.compactNumericCell,
          cell: (holder) => formatQuota(holder.total_remaining_quota),
        },
      ]}
    />
  )
}
