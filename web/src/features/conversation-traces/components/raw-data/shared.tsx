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
/* eslint-disable react-refresh/only-export-components */
import type { LucideIcon } from 'lucide-react'
import type { ReactNode } from 'react'

import { Card, CardContent } from '@/components/ui/card'
import { cn } from '@/lib/utils'

/** Placeholder rendered when a metric has no data yet. */
export const EMPTY_PLACEHOLDER = '—'

/** Clamp a percentage into [0, max] without NaN. */
export function clampPercent(
  value: number | null | undefined,
  max = 100
): number {
  if (value == null || Number.isNaN(value)) return 0
  return Math.min(max, Math.max(0, value))
}

export interface MetricCardProps {
  title: string
  icon: LucideIcon
  children: ReactNode
  className?: string
}

/** Compact card used by the raw pipeline overview metrics. */
export function MetricCard(props: MetricCardProps) {
  const Icon = props.icon
  return (
    <Card size='sm' className={cn('gap-3', props.className)}>
      <CardContent className='flex flex-col gap-2'>
        <div className='text-muted-foreground flex items-center gap-2'>
          <Icon className='size-4' aria-hidden='true' />
          <span className='text-xs font-medium'>{props.title}</span>
        </div>
        {props.children}
      </CardContent>
    </Card>
  )
}

export function MetricValue(props: { children: ReactNode }) {
  return (
    <div className='text-base leading-tight font-semibold'>
      {props.children}
    </div>
  )
}

export function MetricDetail(props: {
  children: ReactNode
  className?: string
}) {
  return (
    <div className={cn('text-muted-foreground text-xs', props.className)}>
      {props.children}
    </div>
  )
}
