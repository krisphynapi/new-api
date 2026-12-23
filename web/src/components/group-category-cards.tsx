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
import { Check, Folder } from 'lucide-react'
import { useTranslation } from 'react-i18next'

import type { GroupCategorySection } from '@/lib/group-category-sections'
import { getLobeIcon } from '@/lib/lobe-icon'
import { cn } from '@/lib/utils'

type GroupCategoryCardsProps = {
  sections: GroupCategorySection[]
  value: string
  onChange: (categoryId: string) => void
  disabled?: boolean
  className?: string
  ariaLabel?: string
}

export function GroupCategoryCards(props: GroupCategoryCardsProps) {
  const { t } = useTranslation()
  return (
    <div
      role='group'
      aria-label={props.ariaLabel ?? t('Vendors')}
      className={cn(
        'grid grid-cols-[repeat(auto-fill,minmax(7rem,1fr))] gap-2',
        props.className
      )}
    >
      {props.sections.map((section) => {
        const active = props.value === section.id
        const icon = section.icon ? getLobeIcon(section.icon, 20) : null
        const label = t('{{count}} groups', { count: section.groups.length })
        return (
          <button
            key={section.id}
            type='button'
            aria-pressed={active}
            aria-label={`${section.name} · ${label}`}
            disabled={props.disabled}
            onClick={() => props.onChange(section.id)}
            className={cn(
              'group relative flex min-h-[5.75rem] min-w-0 flex-col items-center justify-center gap-1.5 rounded-xl border px-2.5 py-3 text-center outline-none',
              'transition-[background-color,border-color,box-shadow,transform] duration-200 ease-out motion-reduce:transition-none',
              'focus-visible:ring-2 focus-visible:ring-ring/50 focus-visible:ring-offset-1 focus-visible:ring-offset-background',
              'disabled:pointer-events-none disabled:opacity-50',
              active
                ? 'border-primary bg-primary/[0.07] text-foreground shadow-sm ring-2 ring-primary/15'
                : 'border-border/70 bg-background/50 text-muted-foreground hover:-translate-y-0.5 hover:border-primary/35 hover:bg-accent/40 hover:text-foreground hover:shadow-sm active:translate-y-0 active:scale-[0.98] motion-reduce:hover:translate-y-0 motion-reduce:active:scale-100'
            )}
          >
            <span
              className={cn(
                'flex size-9 shrink-0 items-center justify-center rounded-lg transition-colors duration-200 motion-reduce:transition-none',
                active
                  ? 'bg-primary/10 text-foreground'
                  : 'bg-muted/70 text-foreground group-hover:bg-muted'
              )}
            >
              {icon ?? <Folder className='size-4' aria-hidden='true' />}
            </span>
            <span className='line-clamp-2 text-xs leading-tight font-medium'>
              {section.name}
            </span>
            <span className='text-muted-foreground text-[10px] leading-none tabular-nums'>
              {label}
            </span>
            <span
              aria-hidden='true'
              className={cn(
                'absolute top-1.5 right-1.5 flex size-4 items-center justify-center rounded-full bg-primary text-primary-foreground ring-2 ring-background',
                'transition-[opacity,transform] duration-200 ease-out motion-reduce:transition-none',
                active ? 'scale-100 opacity-100' : 'scale-50 opacity-0'
              )}
            >
              <Check className='size-2.5' strokeWidth={3} />
            </span>
          </button>
        )
      })}
    </div>
  )
}
