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
import type { ColumnDef } from '@tanstack/react-table'
import { useMemo } from 'react'
import { useTranslation } from 'react-i18next'

import { ActivityTimeCell } from '@/components/activity-time-cell'
import { BadgeCell } from '@/components/data-table'
import { GroupBadge } from '@/components/group-badge'
import { LongText } from '@/components/long-text'
import { StatusBadge } from '@/components/status-badge'
import { TableId } from '@/components/table-id'
import { Checkbox } from '@/components/ui/checkbox'
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from '@/components/ui/tooltip'
import { hasPermission } from '@/lib/admin-permissions'
import { getCurrencyDisplay } from '@/lib/currency'
import { formatQuota } from '@/lib/format'
import { useAuthStore } from '@/stores/auth-store'
import { useSystemConfigStore } from '@/stores/system-config-store'

import {
  USER_STATUS,
  USER_STATUSES,
  USER_ROLES,
  isUserDeleted,
} from '../constants'
import type { UserBanReason } from '../lib/ban-reasons'
import type { User } from '../types'
import { DataTableRowActions } from './data-table-row-actions'
import { UserBanReasonCell } from './user-ban-reason-cell'
import { UserQQCell } from './user-qq-cell'
import { UserQuotaCell } from './user-quota-cell'
import { UserTelegramCell } from './user-telegram-cell'

export function useUsersColumns(
  props: {
    banReasons?: Map<number, UserBanReason>
    onOpenUserDetail?: (userId: number) => void
  } = {}
): ColumnDef<User>[] {
  const { t } = useTranslation()
  // 打开用户详情的回调。由表格组件传入（可选）——
  // 不从 context 强制取，避免列组件在没有 UsersProvider 的场景
  // （比如单独测列）直接抛错。
  const onOpenUserDetail = props.onOpenUserDetail
  const currentUser = useAuthStore((state) => state.auth.user)
  const canReadQQ = hasPermission(currentUser, 'qq_binding', 'read')
  const canReadTelegram = hasPermission(currentUser, 'telegram_binding', 'read')
  useSystemConfigStore((state) => state.config.currency)
  const { meta: currency } = getCurrencyDisplay()
  const quotaUnit = currency.kind === 'tokens' ? t('Tokens') : currency.symbol
  return useMemo<ColumnDef<User>[]>(
    () => [
      {
        id: 'select',
        header: ({ table }) => (
          <Checkbox
            checked={table.getIsAllPageRowsSelected()}
            indeterminate={table.getIsSomePageRowsSelected()}
            onCheckedChange={(value) =>
              table.toggleAllPageRowsSelected(!!value)
            }
            aria-label={t('Select all')}
            className='translate-y-[2px]'
          />
        ),
        cell: ({ row }) => (
          <Checkbox
            checked={row.getIsSelected()}
            onCheckedChange={(value) => row.toggleSelected(!!value)}
            aria-label={t('Select row')}
            className='translate-y-[2px]'
          />
        ),
        enableSorting: false,
        enableHiding: false,
        size: 40,
      },
      {
        accessorKey: 'id',
        header: t('ID'),
        cell: ({ row }) => {
          return (
            <TableId
              value={row.getValue('id') as number}
              className='w-[60px] [font-family:inherit] text-sm'
            />
          )
        },
        size: 80,
        meta: { mobileOrder: 10 },
      },
      {
        accessorKey: 'username',
        header: t('Username'),
        cell: ({ row }) => {
          const username = row.getValue('username') as string
          const displayName = row.original.display_name

          return (
            <div className='flex min-w-[160px] flex-col gap-1'>
              <div className='flex items-center gap-2'>
                {/* 点用户名打开用户详情：额度、请求统计、常用标识（IP/设备/UV）
                    与就地封禁入口都在那里。 */}
                {onOpenUserDetail ? (
                  <button
                    type='button'
                    className='hover:text-primary focus-visible:ring-primary/30 max-w-[140px] truncate rounded-sm text-left text-sm font-normal focus-visible:ring-2 focus-visible:outline-none'
                    onClick={(e) => {
                      e.stopPropagation()
                      onOpenUserDetail(row.original.id)
                    }}
                    title={t('View user details')}
                  >
                    {username}
                  </button>
                ) : (
                  <LongText className='max-w-[140px] text-sm font-normal'>
                    {username}
                  </LongText>
                )}
              </div>
              {displayName && displayName !== username && (
                <div
                  data-table-text='secondary'
                  className='text-muted-foreground max-w-[180px] text-xs font-normal'
                >
                  <LongText>{displayName}</LongText>
                </div>
              )}
            </div>
          )
        },
        enableHiding: false,
        size: 220,
        meta: { mobileTitle: true },
      },
      ...(canReadQQ
        ? ([
            {
              id: 'qq',
              header: t('QQ'),
              cell: ({ row }) => <UserQQCell user={row.original} />,
              size: 220,
              minSize: 180,
              enableSorting: false,
              meta: { mobileOrder: 25 },
            },
          ] as ColumnDef<User>[])
        : []),
      ...(canReadTelegram
        ? ([
            {
              id: 'telegram',
              header: t('Telegram'),
              cell: ({ row }) => <UserTelegramCell user={row.original} />,
              size: 220,
              minSize: 180,
              enableSorting: false,
              meta: { mobileOrder: 26 },
            },
          ] as ColumnDef<User>[])
        : []),
      {
        accessorKey: 'status',
        header: t('Status'),
        cell: ({ row }) => {
          const user = row.original
          const requestCount = user.request_count

          let statusConfig =
            USER_STATUSES[user.status as keyof typeof USER_STATUSES]
          if (isUserDeleted(user)) {
            statusConfig = USER_STATUSES[USER_STATUS.DELETED]
          } else if (user.pre_deleted === 1) {
            statusConfig = USER_STATUSES[USER_STATUS.PRE_DELETED]
          }

          if (!statusConfig) {
            return null
          }

          return (
            <Tooltip>
              <TooltipTrigger render={<div className='-ml-1.5 cursor-help' />}>
                <StatusBadge
                  label={t(statusConfig.labelKey)}
                  variant={
                    isUserDeleted(user)
                      ? 'neutral'
                      : (statusConfig.variant as
                          | 'success'
                          | 'neutral'
                          | 'danger'
                          | 'warning')
                  }
                  copyable={false}
                  className='font-normal'
                />
              </TooltipTrigger>
              <TooltipContent>
                <p className='text-xs'>
                  {t('Requests:')} {requestCount.toLocaleString()}
                </p>
              </TooltipContent>
            </Tooltip>
          )
        },
        filterFn: (row, id, value) => {
          return value.includes(String(row.getValue(id)))
        },
        enableSorting: false,
        size: 120,
        meta: { mobileBadge: true },
      },
      {
        id: 'ban_reason',
        header: t('Ban reason'),
        cell: ({ row }) => {
          const user = row.original
          return (
            <UserBanReasonCell
              userId={user.id}
              username={user.username}
              reason={props.banReasons?.get(user.id)}
              userStatus={user.status}
              userRemark={user.remark}
            />
          )
        },
        enableHiding: false,
        enableSorting: false,
        size: 180,
        meta: { mobileOrder: 35 },
      },
      {
        id: 'quota',
        accessorKey: 'quota',
        header: `${t('Available Balance')} (${quotaUnit})`,
        // Stable component identity keeps the popover open during table refreshes.
        cell: UserQuotaCell,
        size: 180,
        minSize: 160,
        meta: { mobileOrder: 40 },
      },
      {
        accessorKey: 'group',
        header: t('User Group'),
        cell: ({ row }) => {
          const group = row.getValue('group') as string
          return (
            <BadgeCell>
              <GroupBadge group={group} className='font-normal' />
            </BadgeCell>
          )
        },
        filterFn: (row, id, value) => {
          const group = String(
            row.getValue(id) || t('User Group')
          ).toLowerCase()
          const searchValue = String(value).toLowerCase()
          return group.includes(searchValue)
        },
        size: 140,
        meta: { mobileOrder: 30 },
      },
      {
        accessorKey: 'role',
        header: t('Role'),
        cell: ({ row }) => {
          const roleValue = row.getValue('role') as number
          const roleConfig = USER_ROLES[roleValue as keyof typeof USER_ROLES]

          if (!roleConfig) {
            return null
          }

          return <span className='text-sm'>{t(roleConfig.labelKey)}</span>
        },
        filterFn: (row, id, value) => {
          return value.includes(String(row.getValue(id)))
        },
        enableSorting: false,
        size: 120,
        meta: { mobileOrder: 20 },
      },
      {
        id: 'invite_info',
        header: t('Invite Info'),
        cell: ({ row }) => {
          const user = row.original
          const affCount = user.aff_count || 0
          const affHistoryQuota = user.aff_history_quota || 0
          const inviterId = user.inviter_id || 0

          if (affCount === 0 && affHistoryQuota === 0 && inviterId === 0) {
            return <span className='text-muted-foreground text-sm'>—</span>
          }

          return (
            <div
              data-table-text='secondary'
              className='min-w-0 space-y-1 text-xs font-normal'
            >
              {(affCount > 0 || affHistoryQuota !== 0) && (
                <LongText>
                  {t('Invited {{count}} users', { count: affCount })} ·{' '}
                  {t('Earnings')}:{' '}
                  <span className='tabular-nums'>
                    {formatQuota(affHistoryQuota)}
                  </span>
                </LongText>
              )}
              {inviterId > 0 && (
                <LongText className='text-muted-foreground'>
                  {t('Inviter ID: {{id}}', { id: inviterId })}
                </LongText>
              )}
            </div>
          )
        },
        size: 240,
        enableSorting: false,
        meta: { mobileHidden: true },
      },
      {
        id: 'pre_delete_info',
        header: t('Pre-deletion'),
        cell: ({ row }) => {
          const user = row.original
          if (user.pre_deleted !== 1) {
            return <span className='text-muted-foreground text-sm'>—</span>
          }
          const lastActive = Math.max(
            user.last_login_at || 0,
            user.created_at || 0
          )
          const inactiveDays = lastActive
            ? Math.max(0, Math.floor((Date.now() / 1000 - lastActive) / 86400))
            : 0
          return (
            <div
              data-table-text='secondary'
              className='min-w-0 space-y-1 text-xs font-normal'
            >
              <div>
                {t('Inviter')}:{' '}
                <span className='text-foreground font-medium'>
                  {user.inviter_username || '-'}
                </span>{' '}
                (#{user.inviter_id || '-'})
              </div>
              <div>
                {t('Invitee')}:{' '}
                <span className='text-foreground font-medium'>
                  {user.username}
                </span>{' '}
                (#{user.id})
              </div>
              <div className='text-muted-foreground'>
                {t('Inactive days')}: {inactiveDays} · {t('Clawback')}:{' '}
                {formatQuota(user.invitee_quota_at_signup || 0)}
              </div>
            </div>
          )
        },
        size: 260,
        enableSorting: false,
        meta: { mobileHidden: true },
      },
      {
        accessorKey: 'created_at',
        header: t('Time'),
        cell: ({ row }) => (
          <ActivityTimeCell
            createdAt={row.original.created_at ?? 0}
            lastAt={row.original.last_login_at ?? 0}
            lastLabel={t('Last Login')}
            format='absolute'
          />
        ),
        size: 260,
        minSize: 240,
        meta: { mobileHidden: true },
      },
      {
        id: 'actions',
        header: () => t('Actions'),
        cell: ({ row }) => <DataTableRowActions row={row} />,
        meta: { pinned: 'right' as const },
      },
    ],
    // banReasons 必须进依赖：漏了它，列定义会被 useMemo 缓存住，
    // 封禁原因就永远停在首次渲染时的空 Map（表现为「明明封了却显示无限制」）。
    //
    // quotaUnit 已依赖 currencyConfig（货币配置变化会改变单位文案），
    // 故这里不必再单独列 currencyConfig。
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [t, quotaUnit, props.banReasons, onOpenUserDetail, canReadQQ]
  )
}
