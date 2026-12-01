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
import { CrownIcon } from 'lucide-react'
import { useTranslation } from 'react-i18next'

import { cn } from '@/lib/utils'

/**
 * 优先通行证金色标签（spec 227）：订阅卡片/列表里替代额度文案，
 * 一眼看出这是「优先」类型而不是按量套餐。
 */
export function PriorityPassBadge({
  className,
  size = 'sm',
}: {
  className?: string
  size?: 'xs' | 'sm'
}) {
  const { t } = useTranslation()
  return (
    <span
      className={cn(
        'inline-flex shrink-0 items-center gap-1 rounded-full border font-semibold',
        'border-amber-300/70 bg-gradient-to-r from-amber-100 to-yellow-200 text-amber-800',
        'dark:border-amber-400/40 dark:from-amber-500/20 dark:to-yellow-500/20 dark:text-amber-200',
        size === 'xs'
          ? 'px-1.5 py-0 h-4 text-[10px]'
          : 'px-2 py-0.5 text-[11px]',
        className
      )}
    >
      <CrownIcon className={size === 'xs' ? 'size-2.5' : 'size-3'} />
      {t('Priority pass')}
    </span>
  )
}
