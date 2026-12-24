import { ChevronDown } from 'lucide-react'
import { AnimatePresence, motion } from 'motion/react'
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
import type { ReactNode } from 'react'

import { Card } from '@/components/ui/card'
import { MOTION_TRANSITION } from '@/lib/motion'
import { useControllableState } from '@/lib/use-controllable-state'
import { cn } from '@/lib/utils'

type CollapsibleCardProps = {
  title: string
  description?: string
  open?: boolean
  onOpenChange?: (open: boolean) => void
  defaultOpen?: boolean
  className?: string
  children: ReactNode
}

/** 卡片式折叠面板：圆角与列表卡片一致，默认收起，点击标题展开。 */
export function CollapsibleCard(props: CollapsibleCardProps) {
  const [open, setOpen] = useControllableState({
    prop: props.open,
    defaultProp: props.defaultOpen ?? false,
    onChange: props.onOpenChange,
  })
  return (
    <Card
      className={cn('gap-0 overflow-hidden rounded-lg py-0', props.className)}
    >
      <button
        type='button'
        aria-label={props.title}
        onClick={() => setOpen(!open)}
        aria-expanded={open}
        className='hover:bg-muted/40 flex w-full items-center justify-between gap-3 px-4 py-3 text-left transition'
      >
        <div className='min-w-0'>
          <div className='truncate text-sm font-semibold'>{props.title}</div>
          {props.description && (
            <div className='text-muted-foreground truncate text-xs'>
              {props.description}
            </div>
          )}
        </div>
        <ChevronDown
          className={cn(
            'text-muted-foreground size-4 shrink-0 transition-transform duration-200',
            open && 'rotate-180'
          )}
        />
      </button>
      <AnimatePresence initial={false}>
        {open && (
          <motion.div
            initial={{ height: 0, opacity: 0 }}
            animate={{ height: 'auto', opacity: 1 }}
            exit={{ height: 0, opacity: 0 }}
            transition={MOTION_TRANSITION.fast}
            className='overflow-hidden'
          >
            <div className='border-t px-4 py-3'>{props.children}</div>
          </motion.div>
        )}
      </AnimatePresence>
    </Card>
  )
}
