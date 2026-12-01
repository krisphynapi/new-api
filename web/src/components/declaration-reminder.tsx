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
import { AlertTriangle, X } from 'lucide-react'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Link } from '@tanstack/react-router'

import { getSelf } from '@/lib/api'
import { useStatus } from '@/hooks/use-status'

const DISMISS_KEY = 'krisphyn:declaration-reminder-dismissed'

/**
 * 身份声明提醒（spec 184）。
 *
 * 站点不向中国大陆地区提供：未完成「非中国大陆用户身份声明」的用户，
 * 调用「需声明分组」会被后端硬拦截（403）。这里在页面顶部常驻提醒，
 * 避免用户先撞报错再去找入口。
 *
 * 显示条件：站点配置了需声明分组 + 当前用户 declaration_accepted_at = 0。
 * 允许用户临时关闭（存 sessionStorage，刷新后仍隐藏；换标签页会再出现）。
 */
export function DeclarationReminder() {
  const { t } = useTranslation()
  const { status } = useStatus()
  const [dismissed, setDismissed] = useState(() => {
    try {
      return sessionStorage.getItem(DISMISS_KEY) === '1'
    } catch {
      return false
    }
  })

  const groups = (status?.declaration_groups ?? []) as string[]
  const enabled = groups.length > 0

  const selfQuery = useQuery({
    queryKey: ['user', 'self', 'declaration'],
    queryFn: getSelf,
    enabled,
    staleTime: 60_000,
    retry: false,
    meta: { errorToast: false },
  })

  if (!enabled || dismissed || selfQuery.isLoading) return null

  const acceptedAt = Number(
    (selfQuery.data as { data?: { declaration_accepted_at?: number } } | undefined)
      ?.data?.declaration_accepted_at ?? 0
  )
  if (acceptedAt > 0) return null

  const dismiss = () => {
    setDismissed(true)
    try {
      sessionStorage.setItem(DISMISS_KEY, '1')
    } catch {
      // 隐私模式下无法写入，忽略即可
    }
  }

  return (
    <div className='border-amber-300/60 bg-amber-50 dark:border-amber-500/40 dark:bg-amber-500/10 flex items-start gap-2 border-b px-3 py-2 text-xs sm:px-4'>
      <AlertTriangle className='mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-600' />
      <div className='min-w-0 flex-1 leading-5'>
        <span className='font-medium'>
          {t('Identity declaration required')}
        </span>
        <span className='text-muted-foreground ml-1'>
          {t(
            'This site is not available in mainland China. Complete the non-mainland identity declaration before using the declaration-only groups, otherwise requests will be rejected.'
          )}
        </span>
        <Link
          to='/profile'
          className='text-primary ml-1 font-medium underline underline-offset-2'
        >
          {t('Go to Profile')}
        </Link>
      </div>
      <button
        type='button'
        onClick={dismiss}
        className='text-muted-foreground hover:text-foreground shrink-0 rounded p-0.5'
        aria-label={t('Dismiss')}
      >
        <X className='h-3.5 w-3.5' />
      </button>
    </div>
  )
}
