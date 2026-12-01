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
*/
import { useQuery } from '@tanstack/react-query'
import { Gift, Ticket } from 'lucide-react'
import { useTranslation } from 'react-i18next'

import { IconBadge } from '@/components/ui/icon-badge'
import { Progress } from '@/components/ui/progress'

import { getLuckyWheelMilestone } from '../../lucky-wheel/api'

export function MilestoneCard() {
  const { t } = useTranslation()
  const query = useQuery({
    queryKey: ['lucky-wheel', 'milestone'],
    queryFn: getLuckyWheelMilestone,
    staleTime: 30_000,
    retry: false,
  })
  const data = query.data
  if (!data?.milestones?.length) return null

  const total = data.total_recharged ?? 0
  const items = [...data.milestones].sort((a, b) => a.threshold - b.threshold)
  const next = items.find((m) => !m.reached)
  const prevThreshold = [...items].reverse().find((m) => m.reached)?.threshold ?? 0
  const progress = next
    ? Math.min(100, Math.max(0, ((total - prevThreshold) / (next.threshold - prevThreshold)) * 100))
    : 100

  return (
    <div className='rounded-lg border p-4 sm:p-5'>
      <div className='flex items-center gap-2'>
        <IconBadge tone='chart-4' size='sm'><Gift /></IconBadge>
        <span className='font-semibold'>{t('Recharge Milestones')}</span>
        <span className='text-muted-foreground ml-auto text-xs'>
          {t('Total recharged')}: ¥{total.toFixed(2)}
        </span>
      </div>
      {next && (
        <div className='mt-3'>
          <Progress value={progress} className='h-2' />
          <p className='text-muted-foreground mt-1.5 text-xs'>
            {t('Next milestone')}: ¥{next.threshold} · {next.tickets} {t('Tickets')}
          </p>
        </div>
      )}
      <div className='mt-3 grid gap-2 sm:grid-cols-3'>
        {items.map((m) => (
          <div key={m.id}
            className={`flex items-center justify-between rounded-md border px-3 py-2 text-sm ${
              m.reached ? 'border-green-500/40 bg-green-500/5' : 'opacity-70'
            }`}>
            <span>
              ¥{m.threshold}
              <span className='text-muted-foreground ml-1 text-xs'>
                {m.reached ? (m.granted ? t('Claimed') : t('Reached')) : t('Not reached')}
              </span>
            </span>
            <span className='flex items-center gap-1 font-medium'>
              <Ticket className='size-3.5' />+{m.tickets}
            </span>
          </div>
        ))}
      </div>
    </div>
  )
}
