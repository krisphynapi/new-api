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
import { Loader2 } from 'lucide-react'
import { useTranslation } from 'react-i18next'

/**
 * WildMonkeyLiveBadge 实时刷新状态指示。
 *
 * 页面上所有数字都是每 5 秒自动刷新的，用户需要知道「这个数字是活的」，
 * 否则会以为它停在旧值上、然后去手动刷新页面。
 *
 * 刷新中（isFetching）显示转圈，静止时显示脉冲点 —— 一眼能看出还在自动更新。
 */
export function WildMonkeyLiveBadge(props: { isFetching: boolean }) {
  const { t } = useTranslation()

  return (
    <span
      className='text-muted-foreground inline-flex items-center gap-1.5 text-xs'
      aria-live='polite'
    >
      {props.isFetching ? (
        <>
          <Loader2
            className='size-3 animate-spin'
            aria-hidden='true'
          />
          {t('Refreshing…')}
        </>
      ) : (
        <>
          <span
            className='relative inline-flex size-1.5'
            aria-hidden='true'
          >
            <span className='absolute inline-flex size-full animate-ping rounded-full bg-emerald-500 opacity-75' />
            <span className='relative inline-flex size-1.5 rounded-full bg-emerald-500' />
          </span>
          {t('Auto-refreshing every 5 seconds')}
        </>
      )}
    </span>
  )
}
