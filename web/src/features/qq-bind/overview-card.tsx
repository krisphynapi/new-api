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
import { Activity, Users } from 'lucide-react'
import { useTranslation } from 'react-i18next'

import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card'
import { adminListQQBind } from './api'

/** Users 页面顶部的 QQ 绑定概览，不再单独保留 /qq-bindings 页面。 */
export function QQBindingOverview() {
  const { t } = useTranslation()
  const { data } = useQuery({
    queryKey: ['qq-admin', 'overview'],
    queryFn: () => adminListQQBind({ p: 1, page_size: 1 }),
    refetchInterval: 5000,
  })
  const stats = data?.stats

  return (
    <Card className='gap-0 overflow-hidden py-0'>
      <CardHeader className='px-4 py-4'>
        <CardTitle className='text-base'>{t('QQ Bindings')}</CardTitle>
        <CardDescription className='mt-1 text-xs'>
          {t('Manage QQ bindings for users.')}
        </CardDescription>
      </CardHeader>
      <CardContent className='grid grid-cols-1 gap-3 border-t p-4 sm:grid-cols-3'>
        <div className='rounded-lg border bg-muted/40 p-4'>
          <div className='flex items-center gap-2 text-xs text-muted-foreground'>
            <Users className='size-4' />
            {t('Bound accounts')}
          </div>
          <div className='mt-1 text-2xl font-semibold tabular-nums'>
            {stats?.bound_total ?? 0}
          </div>
        </div>
        <div className='rounded-lg border bg-muted/40 p-4'>
          <div className='flex items-center gap-2 text-xs text-muted-foreground'>
            <Activity className='size-4' />
            {t("Today's check-ins")}
          </div>
          <div className='mt-1 text-2xl font-semibold tabular-nums'>
            {stats?.today_checked_in ?? 0}
          </div>
        </div>
        <div className='rounded-lg border bg-muted/40 p-4'>
          <div className='flex items-center gap-2 text-xs text-muted-foreground'>
            <Activity className='size-4' />
            {t("Today's check-in rate")}
          </div>
          <div className='mt-1 text-2xl font-semibold tabular-nums'>
            {(stats?.today_checkin_rate ?? 0).toFixed(1)}%
          </div>
        </div>
      </CardContent>
    </Card>
  )
}