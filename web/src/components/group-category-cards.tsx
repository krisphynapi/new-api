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
  /** Dense tiles for the key-creation dialog where only a few fit per row. */
  compact?: boolean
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
        props.compact
          ? 'grid grid-cols-4 gap-1.5'
          : 'grid grid-cols-[repeat(auto-fill,minmax(7rem,1fr))] gap-2',
        props.className
      )}
    >
      {props.sections.map((section) => {
        const active = props.value === section.id
        const icon = section.icon
          ? getLobeIcon(section.icon, props.compact ? 16 : 20)
          : null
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
              'group relative flex min-w-0 flex-col items-center justify-center border text-center outline-none',
              'transition-[background-color,border-color,box-shadow,transform] duration-200 ease-out motion-reduce:transition-none',
              'focus-visible:ring-2 focus-visible:ring-ring/50 focus-visible:ring-offset-1 focus-visible:ring-offset-background',
              'disabled:pointer-events-none disabled:opacity-50',
              props.compact
                ? 'min-h-[4.5rem] gap-1 rounded-lg px-1.5 py-2'
                : 'min-h-[5.75rem] gap-1.5 rounded-xl px-2.5 py-3',
              active
                ? 'border-primary bg-primary/[0.07] text-foreground shadow-sm ring-2 ring-primary/15'
                : 'border-border/70 bg-background/50 text-muted-foreground hover:-translate-y-0.5 hover:border-primary/35 hover:bg-accent/40 hover:text-foreground hover:shadow-sm active:translate-y-0 active:scale-[0.98] motion-reduce:hover:translate-y-0 motion-reduce:active:scale-100'
            )}
          >
            <span
              className={cn(
                'flex shrink-0 items-center justify-center transition-colors duration-200 motion-reduce:transition-none',
                props.compact ? 'size-7 rounded-md' : 'size-9 rounded-lg',
                active
                  ? 'bg-primary/10 text-foreground'
                  : 'bg-muted/70 text-foreground group-hover:bg-muted'
              )}
            >
              {icon ?? (
                <Folder
                  className={props.compact ? 'size-3.5' : 'size-4'}
                  aria-hidden='true'
                />
              )}
            </span>
            <span
              className={cn(
                'line-clamp-2 leading-tight font-medium',
                props.compact ? 'text-[11px]' : 'text-xs'
              )}
            >
              {section.name}
            </span>
            {!props.compact && (
              <span className='text-muted-foreground text-[10px] leading-none tabular-nums'>
                {label}
              </span>
            )}
            <span
              aria-hidden='true'
              className={cn(
                'absolute flex items-center justify-center rounded-full bg-primary text-primary-foreground ring-2 ring-background',
                props.compact
                  ? 'top-1 right-1 size-3.5'
                  : 'top-1.5 right-1.5 size-4',
                'transition-[opacity,transform] duration-200 ease-out motion-reduce:transition-none',
                active ? 'scale-100 opacity-100' : 'scale-50 opacity-0'
              )}
            >
              <Check
                className={props.compact ? 'size-2' : 'size-2.5'}
                strokeWidth={3}
              />
            </span>
          </button>
        )
      })}
    </div>
  )
}
