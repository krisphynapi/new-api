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
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { Link2, Unlink } from 'lucide-react'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { hasPermission } from '@/lib/admin-permissions'
import { useAuthStore } from '@/stores/auth-store'

import { adminClearQQBind, adminSetQQBind } from '@/features/qq-bind/api'
import type { User } from '../types'

function maskQQ(value: string) {
  if (value.length <= 12) return value
  return `${value.slice(0, 6)}…${value.slice(-4)}`
}

/** Users 表格里的 QQ 绑定单元格：展示绑定状态，并就地绑定/修改/解绑。 */
export function UserQQCell({ user }: { user: User }) {
  const { t } = useTranslation()
  const qc = useQueryClient()
  const currentUser = useAuthStore((state) => state.auth.user)
  const canBind = hasPermission(currentUser, 'qq_binding', 'bind')
  const canUnbind = hasPermission(currentUser, 'qq_binding', 'unbind')
  const [open, setOpen] = useState(false)
  const [value, setValue] = useState(user.qq_id || '')

  const refresh = () => {
    qc.invalidateQueries({ queryKey: ['users'] })
    qc.invalidateQueries({ queryKey: ['qq-admin'] })
  }

  const setMut = useMutation({
    mutationFn: () => adminSetQQBind(user.id, value.trim()),
    onSuccess: () => {
      toast.success(t('Saved'))
      setOpen(false)
      refresh()
    },
    onError: (e: Error) =>
      toast.error(e?.message || t('Save failed')),
  })

  const clearMut = useMutation({
    mutationFn: () => adminClearQQBind(user.id),
    onSuccess: () => {
      toast.success(t('Unbound'))
      setOpen(false)
      refresh()
    },
    onError: (e: Error) =>
      toast.error(e?.message || t('Operation failed')),
  })

  const openDialog = () => {
    setValue(user.qq_id || '')
    setOpen(true)
  }

  return (
    <>
      <div className='flex items-center gap-2'>
        {user.qq_id ? (
          <Badge
            variant='secondary'
            className='max-w-[130px] truncate font-normal'
            title={user.qq_id}
          >
            {maskQQ(user.qq_id)}
          </Badge>
        ) : (
          <span className='text-muted-foreground text-xs'>{t('Not bound')}</span>
        )}
        {canBind && (
          <Button
            variant='ghost'
            size='sm'
            className='h-7 px-2 text-xs'
            onClick={openDialog}
          >
            <Link2 className='me-1 size-3.5' />
            {user.qq_id ? t('Edit') : t('Bind')}
          </Button>
        )}
      </div>

      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className='sm:max-w-md'>
          <DialogHeader>
            <DialogTitle>
              {t('Set QQ binding')} · {user.username}
            </DialogTitle>
          </DialogHeader>
          <div className='space-y-3'>
            <Input
              value={value}
              placeholder={t('Enter QQ number, leave empty to unbind')}
              onChange={(e) => setValue(e.target.value)}
            />
            <div className='flex justify-between gap-2'>
              {user.qq_id && canUnbind ? (
                <Button
                  variant='ghost'
                  className='text-destructive'
                  disabled={clearMut.isPending}
                  onClick={() => clearMut.mutate()}
                >
                  <Unlink className='me-1 size-4' />
                  {t('Unbind')}
                </Button>
              ) : (
                <span />
              )}
              <div className='flex gap-2'>
                <Button variant='outline' onClick={() => setOpen(false)}>
                  {t('Cancel')}
                </Button>
                <Button
                  disabled={setMut.isPending || !value.trim() || !canBind}
                  onClick={() => setMut.mutate()}
                >
                  {t('Save')}
                </Button>
              </div>
            </div>
          </div>
        </DialogContent>
      </Dialog>
    </>
  )
}