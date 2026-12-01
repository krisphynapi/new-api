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
import { Heart } from 'lucide-react'
import { useTranslation } from 'react-i18next'

import { UserAvatar } from '@/components/ui/user-avatar'
import { cn } from '@/lib/utils'

import { formatShare } from '../lib/format'
import type { RankedSponsor, RankingPeriod } from '../types'

/** Format a money amount (in ¥) like `¥1,234` or `¥12.5`. */
function formatMoney(value: number): string {
  if (!Number.isFinite(value) || value <= 0) return '¥0'
  return `¥${value.toLocaleString(undefined, {
    minimumFractionDigits: 0,
    maximumFractionDigits: 2,
  })}`
}

type SponsorSectionProps = {
  rows: RankedSponsor[]
  /**
   * 榜单周期（today/week/month/year）。
   *
   * ★ spec 053：赞助榜**已与 period 完全解耦**——永远展示全时段累计总榜
   * （老板要求「不管上面显示的是今年、本周还是本月，永远都是总的」）。
   * 该 prop 因此**不再参与任何计算与文案**，仅保留以维持与 `index.tsx`
   * 调用方一致的组件签名（去掉会引发无谓的连锁改动）。
   */
  period: RankingPeriod
}

/**
 * 「赞助榜」区块：按赞助金额对用户排名，**永远是全时段总榜**。
 *
 * 统计口径（spec 039/042）= 真实充值（**仅支付回调成功**的单，pending 一律不计）
 * + 管理员手动调账。
 *
 * ★ 统计窗口（spec 053）：**全时段累计，与顶部 period 切换器无关**。
 * 后端 `buildRankingsSnapshot` 固定调用 `GetSponsorTotals(0, 0)`，
 * 因此不论 period 选今日/本周/本月/今年，本区块的数据与排名完全一致。
 */
export function SponsorSection(props: SponsorSectionProps) {
  const { t } = useTranslation()
  const rows = props.rows
  const maxMoney = rows.reduce(
    (max, row) => (row.total_money > max ? row.total_money : max),
    0
  )
  const grandTotal = rows.reduce((sum, row) => sum + row.total_money, 0)

  return (
    <section className='bg-card overflow-hidden rounded-lg border'>
      <header className='px-5 py-4'>
        <h2 className='text-foreground inline-flex items-center gap-2 text-base font-semibold'>
          <Heart className='size-4 text-rose-500' />
          {t('Sponsors')}
        </h2>
        <p className='text-muted-foreground mt-1 text-sm'>
          {t('Sponsors ranked by lifetime top-up amount')}
          {grandTotal > 0 ? ` · ${t('Total')} ${formatMoney(grandTotal)}` : ''}
        </p>
      </header>

      {rows.length === 0 ? (
        <div className='text-muted-foreground/80 border-t px-5 py-8 text-center text-sm'>
          {t('No sponsor records yet')}
        </div>
      ) : (
        <ul className='border-t'>
          {rows.map((row) => (
            <SponsorRow key={row.user_id} row={row} maxMoney={maxMoney} />
          ))}
        </ul>
      )}
    </section>
  )
}

function SponsorRow(props: { row: RankedSponsor; maxMoney: number }) {
  // i18n：组件内使用了 t('times')，必须从 hook 取翻译函数（漏了会 ReferenceError: t is not defined）
  const { t } = useTranslation()
  const { row, maxMoney } = props
  const ratio = maxMoney > 0 ? row.total_money / maxMoney : 0
  // 保底 2% 宽度，保证极小值也可见；榜首用户为满格。
  const widthPct = Math.max(ratio * 100, 2)

  return (
    <li className='border-b px-5 py-3 last:border-b-0'>
      <div className='flex items-center gap-3'>
        <span
          className={cn(
            'flex size-6 shrink-0 items-center justify-center rounded-md text-xs font-semibold tabular-nums',
            row.rank <= 3
              ? 'bg-rose-500/15 text-rose-500'
              : 'bg-muted text-muted-foreground'
          )}
        >
          {row.rank}
        </span>
        <UserAvatar
          source={{ avatar: row.avatar, username: row.username }}
          className='size-7 shrink-0'
          fallbackClassName='text-[11px]'
        />
        <div className='min-w-0 flex-1'>
          <p className='text-foreground truncate text-sm font-medium'>
            {row.username}
          </p>
          <p className='text-muted-foreground/80 text-[11px]'>
            {row.times} {t('times')}
          </p>
        </div>
        <div className='shrink-0 text-right'>
          <p className='text-foreground font-mono text-sm font-semibold tabular-nums'>
            {formatMoney(row.total_money)}
          </p>
          <p className='text-muted-foreground/80 font-mono text-[11px] tabular-nums'>
            {formatShare(row.share)}
          </p>
        </div>
      </div>
      <div className='bg-muted mt-2 h-1.5 w-full overflow-hidden rounded-full'>
        <div
          className='h-full rounded-full bg-rose-500 transition-all'
          style={{ width: `${widthPct}%` }}
        />
      </div>
    </li>
  )
}
