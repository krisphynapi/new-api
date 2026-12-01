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
import { useQuery } from '@tanstack/react-query'
import { BarChart3 } from 'lucide-react'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'

import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { cn } from '@/lib/utils'

import { getImageTaskStats, type ImageTaskGroupStat } from '../api'

const RANGE_OPTIONS = [1, 7, 30, 90]

function formatSeconds(seconds: number) {
  if (!Number.isFinite(seconds) || seconds <= 0) return '0s'
  if (seconds < 60) return `${seconds.toFixed(1)}s`
  const minutes = Math.floor(seconds / 60)
  const rest = Math.round(seconds % 60)
  return `${minutes}m ${rest}s`
}

function StatBar(props: { label: string; item: ImageTaskGroupStat }) {
  const { t } = useTranslation()
  const percent =
    props.item.total > 0 ? (props.item.success / props.item.total) * 100 : 0
  return (
    <div className='space-y-1'>
      <div className='flex items-center justify-between gap-2 text-[11px]'>
        <span className='truncate font-medium'>{props.label}</span>
        <span className='text-muted-foreground shrink-0 tabular-nums'>
          {t('{{success}}/{{total}}', {
            success: props.item.success,
            total: props.item.total,
          })}
          {' · '}
          {formatSeconds(props.item.avg_seconds)}
        </span>
      </div>
      <div className='bg-muted h-1.5 w-full overflow-hidden rounded-full'>
        <div
          className='h-full rounded-full bg-emerald-500/80'
          style={{ width: `${Math.min(100, percent)}%` }}
        />
      </div>
    </div>
  )
}

/**
 * 生图统计（spec 245）：按模型 / 分组 / 天看数量、成功率与平均耗时。
 */
export function ImageTaskStatsPanel({ className }: { className?: string }) {
  const { t } = useTranslation()
  const [days, setDays] = useState(7)

  const statsQuery = useQuery({
    queryKey: ['image-workbench', 'stats', days],
    queryFn: () => getImageTaskStats(days),
    staleTime: 30_000,
  })
  const stats = statsQuery.data

  if (!stats || stats.total === 0) {
    return (
      <div
        className={cn(
          'text-muted-foreground py-4 text-center text-xs',
          className
        )}
      >
        {t('No generation records in this period')}
      </div>
    )
  }

  const maxDay = Math.max(1, ...stats.by_day.map((day) => day.total))

  return (
    <div className={cn('space-y-3', className)}>
      <div className='flex items-center justify-between gap-2'>
        <span className='flex items-center gap-1.5 text-xs font-medium'>
          <BarChart3 className='size-3.5' />
          {t('Generation stats')}
        </span>
        <Select
          value={String(days)}
          onValueChange={(v) => v !== null && setDays(Number(v))}
        >
          <SelectTrigger className='h-7 w-24 text-xs'>
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {RANGE_OPTIONS.map((option) => (
              <SelectItem key={option} value={String(option)}>
                {t('Last {{count}} days', { count: option })}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>

      <div className='grid grid-cols-4 gap-2'>
        {[
          { label: t('Total'), value: stats.total },
          { label: t('Succeeded'), value: stats.success },
          { label: t('Failed'), value: stats.failed },
          { label: t('Avg duration'), value: formatSeconds(stats.avg_seconds) },
        ].map((item) => (
          <div
            key={item.label}
            className='border-border/60 bg-muted/30 rounded-md border p-2 text-center'
          >
            <p className='text-sm font-semibold tabular-nums'>{item.value}</p>
            <p className='text-muted-foreground text-[10px] leading-tight'>
              {item.label}
            </p>
          </div>
        ))}
      </div>

      {stats.by_day.length > 0 ? (
        <div className='space-y-1'>
          <p className='text-muted-foreground text-[11px] font-medium'>
            {t('Daily output')}
          </p>
          <div className='flex h-16 items-end gap-1'>
            {stats.by_day.map((day) => (
              <div
                key={day.day}
                className='group relative flex-1'
                title={`${day.day}: ${day.success}/${day.total} · ${formatSeconds(day.avg_seconds)}`}
              >
                <div
                  className='bg-primary/70 group-hover:bg-primary w-full rounded-t'
                  style={{ height: `${(day.total / maxDay) * 100}%` }}
                />
              </div>
            ))}
          </div>
        </div>
      ) : null}

      {stats.by_model.length > 0 ? (
        <div className='space-y-1.5'>
          <p className='text-muted-foreground text-[11px] font-medium'>
            {t('By model')}
          </p>
          {stats.by_model.slice(0, 6).map((item) => (
            <StatBar key={item.key} label={item.key} item={item} />
          ))}
        </div>
      ) : null}

      {stats.by_group.length > 0 ? (
        <div className='space-y-1.5'>
          <p className='text-muted-foreground text-[11px] font-medium'>
            {t('By group')}
          </p>
          {stats.by_group.slice(0, 6).map((item) => (
            <StatBar key={item.key} label={item.key} item={item} />
          ))}
        </div>
      ) : null}
    </div>
  )
}
