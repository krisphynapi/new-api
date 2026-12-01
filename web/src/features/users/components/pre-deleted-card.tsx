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
// 预注销名单卡片（管理员）。被邀请用户两周无使用自动进入此名单；
// 管理员可彻底删除或恢复。
import { AlertTriangle, RefreshCw, Undo2 } from 'lucide-react'
import { useCallback, useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { Skeleton } from '@/components/ui/skeleton'

import {
  getPreDeletedUsers,
  restorePreDeletedUser,
  scanPreDeletedUsers,
  type PreDeletedUserItem,
} from '../api'

export function PreDeletedUsersCard() {
  const { t } = useTranslation()
  const [users, setUsers] = useState<PreDeletedUserItem[]>([])
  const [loading, setLoading] = useState(true)
  const [scanning, setScanning] = useState(false)
  const [busyId, setBusyId] = useState<number | null>(null)
  const load = useCallback(async () => {
    setLoading(true)
    try {
      const res = await getPreDeletedUsers()
      setUsers(res.data?.users ?? [])
    } catch {
      toast.error(t('Operation failed'))
    } finally {
      setLoading(false)
    }
  }, [t])

  useEffect(() => {
    void load()
  }, [load])

  const runScan = async () => {
    setScanning(true)
    try {
      const res = await scanPreDeletedUsers()
      toast.success(
        t('Scan complete. {{count}} account(s) moved to pre-deletion.', {
          count: res.data?.affected ?? 0,
        })
      )
      await load()
    } catch {
      toast.error(t('Operation failed'))
    } finally {
      setScanning(false)
    }
  }

  const restore = async (id: number) => {
    setBusyId(id)
    try {
      await restorePreDeletedUser(id)
      toast.success(t('Account restored'))
      await load()
    } catch {
      toast.error(t('Operation failed'))
    } finally {
      setBusyId(null)
    }
  }

  return (
    <Card data-card-hover='false' className='bg-muted/20 gap-0 py-0'>
      <div className='flex flex-wrap items-center gap-2 px-3 py-2.5 sm:px-4'>
        <AlertTriangle className='size-4 shrink-0 text-amber-500' />
        <span className='text-sm font-semibold'>{t('Pre-deletion list')}</span>
        {!loading && users.length > 0 && (
          <Badge variant='outline' className='px-1.5 py-0 text-[10px]'>
            {users.length}
          </Badge>
        )}
        <Button
          size='sm'
          variant='outline'
          onClick={runScan}
          disabled={scanning}
          className='ml-auto h-7 gap-1 rounded-full px-2.5 text-xs'
        >
          <RefreshCw
            className={scanning ? 'size-3.5 animate-spin' : 'size-3.5'}
          />
          {t('Scan now')}
        </Button>
      </div>
      <div className='space-y-2 border-t px-3 py-2.5 sm:px-4'>
        <p className='text-muted-foreground text-[11px] leading-4'>
          {t(
            'Invited accounts with no usage for 14 days are moved here automatically; the inviter is clawed back their earned quota. These accounts can still log in.'
          )}
        </p>
        {loading && (
          <div className='space-y-1.5'>
            <Skeleton className='h-12 w-full' />
            <Skeleton className='h-12 w-full' />
          </div>
        )}
        {!loading && users.length === 0 && (
          <p className='text-muted-foreground py-2 text-center text-xs'>
            {t('No accounts in the pre-deletion list')}
          </p>
        )}
        {!loading && users.length > 0 && (
          <div className='space-y-1.5'>
            {users.map((u) => (
              <div
                key={u.id}
                className='bg-card flex items-center gap-2 rounded-lg border px-2.5 py-2'
              >
                <div className='min-w-0 flex-1'>
                  <div className='flex items-center gap-1.5'>
                    <span className='truncate text-xs font-medium'>
                      {u.username}
                    </span>
                    <Badge
                      variant='outline'
                      className='shrink-0 px-1 py-0 text-[10px]'
                    >
                      #{u.id}
                    </Badge>
                  </div>
                  <div className='text-muted-foreground mt-0.5 truncate text-[11px]'>
                    {t('Invited by')}:{' '}
                    {u.inviter_username || u.inviter_aff_code || '-'} (
                    {u.inviter_id || '-'}) · {t('Clawback')}:{' '}
                    {u.invitee_quota_at_signup}
                  </div>
                </div>
                <div className='flex shrink-0 items-center gap-1'>
                  <Button
                    size='sm'
                    variant='outline'
                    disabled={busyId === u.id}
                    onClick={() => restore(u.id)}
                    className='h-7 gap-1 rounded-full px-2 text-[11px]'
                  >
                    <Undo2 className='size-3.5' />
                    {t('Restore')}
                  </Button>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </Card>
  )
}
