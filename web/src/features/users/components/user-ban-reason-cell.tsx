/*
Copyright (C) 2023-2026 QuantumNous

This program is free software: you can redistribute it and/or modify
it under the terms of the GNU Affero General Public License as
published by the Free Software Foundation, either version 3 of the License, or
(at your option) any later version.

This program is distributed in the hope that it will be useful,
but WITHOUT ANY WARRANTY; without even the implied warranty of
MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE. See the
GNU Affero General Public License for more details.

You should have received a copy of the GNU Affero General Public License
along with this program. If not, see <https://www.gnu.org/licenses/>.

For commercial licensing, please contact support@quantumnous.com
*/
import {
  AlertTriangle,
  Ban,
  ChevronRight,
  CircleCheck,
  Clock,
  ShieldAlert,
} from 'lucide-react'
import { useTranslation } from 'react-i18next'

import { Badge } from '@/components/ui/badge'
import {
  Popover,
  PopoverContent,
  PopoverTitle,
  PopoverTrigger,
} from '@/components/ui/popover'
import { formatTimestampToDate } from '@/lib/format'

import { riskRuleLabel } from '@/features/access-v2/lib/gate-messages'

import type { UserBanReason } from '../lib/ban-reasons'

/** riskLevelBadgeVariant 风险等级对应的徽章配色。 */
function riskLevelVariant(level: string): 'destructive' | 'warning' | 'secondary' {
  if (level === 'high') return 'destructive'
  if (level === 'medium') return 'warning'
  return 'secondary'
}

/** 等级文案用有限的静态 key，不用动态拼接（缺 key 时 i18next 会原样返回标识符）。 */
function riskLevelLabel(t: (key: string) => string, level: string): string {
  if (level === 'high') return t('High')
  if (level === 'medium') return t('Medium')
  return t('Low')
}

/**
 * UserBanReasonCell 用户列表里的「封禁原因」单元格。
 *
 * 目标是让管理员**在列表里一眼看出三件事**：
 *   1. 牵扯到的账号（用户名 + ID）
 *   2. 账号被封的原因
 *   3. 触发这条封禁的风控事件（规则 / 等级 / 证据 / 时间）
 *
 * 视觉上遵循一条规律：**被封 → 红色徽章 + 可展开详情；正常 → 低调的中性点**。
 * 这样扫一眼就能定位问题账号，不会让正常行全是噪声。
 */
export function UserBanReasonCell(props: {
  reason?: UserBanReason
  userId: number
  username?: string
  /** 存量封禁账号在新审计表里没有行，用用户列表自带的 status/remark 兜底。 */
  userStatus?: number
  userRemark?: string
}) {
  const { t } = useTranslation()

  // 用户列表自身的数据才是最终事实源：status 非 1 或有 remark 即视为被封，
  // 审计流水只是「关联决策」的增强。升级前就存在的封禁账号因此不会误显示
  // 绿色的「No restrictions」。
  // 只有 status !== 1 才算被封；remark 是管理员备注，启用账号也可能有，不能单独触发封禁态。
  const hasLegacyReason = props.userStatus !== undefined && props.userStatus !== 1
  const reason: UserBanReason | undefined = props.reason ?? (hasLegacyReason ? {
    user_id: props.userId,
    username: props.username ?? '',
    status: 2,
    remark: props.userRemark ?? '',
    banned_at: 0,
    events: [],
  } : undefined)
  const hasReason = Boolean(reason && (reason.remark || reason.events.length > 0 || hasLegacyReason))

  if (!hasReason) {
    return (
      <span className='text-muted-foreground inline-flex items-center gap-1.5 text-xs'>
        <CircleCheck className='size-3 text-emerald-500/70' aria-hidden='true' />
        {t('No restrictions')}
      </span>
    )
  }

  const topEvent = reason?.events[0]

  return (
    <Popover>
      <PopoverTrigger
        render={
          <button
            type='button'
            className='hover:bg-danger/10 focus-visible:ring-danger/30 inline-flex max-w-full items-center gap-1.5 rounded-md px-1.5 py-0.5 text-xs transition-colors focus-visible:ring-2 focus-visible:outline-none'
          />
        }
      >
        <Ban className='size-3.5 shrink-0 text-destructive' aria-hidden='true' />
        <span className='text-destructive max-w-[150px] truncate font-medium'>
          {reason?.remark || topEvent?.title || t('Banned')}
        </span>
        <ChevronRight
          className='text-muted-foreground size-3 shrink-0'
          aria-hidden='true'
        />
      </PopoverTrigger>

      <PopoverContent
        className='w-[min(92vw,30rem)] p-0'
        align='start'
        side='right'
      >
        <div className='max-h-[70vh] overflow-y-auto'>
          {/* ── 头部：牵扯到的账号 ───────────────────────────── */}
          <div className='bg-muted/40 border-b px-3 py-2.5'>
            <PopoverTitle className='flex items-center gap-1.5 text-sm'>
              <ShieldAlert
                className='size-4 text-destructive'
                aria-hidden='true'
              />
              {t('Ban details')}
            </PopoverTitle>
            <dl className='mt-2 grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-xs'>
              <dt className='text-muted-foreground'>{t('Username')}</dt>
              <dd className='font-medium break-all'>
                {reason?.username || props.username || '-'}
              </dd>
              <dt className='text-muted-foreground'>{t('User ID')}</dt>
              <dd className='font-mono tabular-nums'>{props.userId}</dd>
              {reason?.banned_at ? (
                <>
                  <dt className='text-muted-foreground'>{t('Banned at')}</dt>
                  <dd className='flex items-center gap-1'>
                    <Clock className='size-3 text-muted-foreground' aria-hidden='true' />
                    {formatTimestampToDate(reason.banned_at)}
                  </dd>
                </>
              ) : null}
            </dl>
          </div>

          {/* ── 触发原因 ─────────────────────────────────────── */}
          <div className='border-b px-3 py-2.5'>
            <div className='text-muted-foreground text-xs font-medium'>
              {t('Triggered by')}
            </div>
            <p className='mt-1 text-sm break-words'>
              {reason?.remark || topEvent?.title || t('Banned')}
            </p>
          </div>

          {/* ── 关联风控事件 ─────────────────────────────────── */}
          <div className='px-3 py-2.5'>
            <div className='text-muted-foreground mb-2 flex items-center gap-1.5 text-xs font-medium'>
              <AlertTriangle className='size-3' aria-hidden='true' />
              {t('Risk events')} ({reason?.events.length ?? 0})
            </div>

            {reason?.events.length ? (
              <ol className='space-y-2'>
                {reason.events.map((event) => (
                  <li
                    key={event.id}
                    className='border-destructive/30 bg-destructive/5 rounded-md border px-2.5 py-2'
                  >
                    <div className='flex flex-wrap items-center gap-1.5'>
                      <Badge
                        variant={riskLevelVariant(event.level)}
                        className='text-[10px]'
                      >
                        {riskLevelLabel(t, event.level)}
                      </Badge>
                      <span className='text-xs font-medium'>
                        {riskRuleLabel(event.rule_key)}
                      </span>
                      <span className='text-muted-foreground ml-auto text-[10px] tabular-nums'>
                        {formatTimestampToDate(event.created_at)}
                      </span>
                    </div>
                    {event.title ? (
                      <p className='mt-1 text-xs break-words'>{event.title}</p>
                    ) : null}
                    {event.evidence ? (
                      <p className='text-muted-foreground mt-1 font-mono text-[10px] break-all'>
                        {event.evidence}
                      </p>
                    ) : null}
                    {event.handle_note ? (
                      <p className='text-muted-foreground mt-1 text-[10px] italic'>
                        {t('Handle note')}: {event.handle_note}
                      </p>
                    ) : null}
                  </li>
                ))}
              </ol>
            ) : (
              <p className='text-muted-foreground text-xs'>
                {t('No risk events linked to this account.')}
              </p>
            )}
          </div>
        </div>
      </PopoverContent>
    </Popover>
  )
}
