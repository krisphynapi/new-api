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
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { Ban } from 'lucide-react'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { ConfirmDialog } from '@/components/confirm-dialog'
import { Button } from '@/components/ui/button'
import { hasPermission } from '@/lib/admin-permissions'
import { useAuthStore } from '@/stores/auth-store'

import { blockWildMonkeyUpstream } from '../api'

/**
 * BlockUpstreamButton 「封禁此上游」按钮。
 *
 * 场景：看板发现某个上游失败率畸高、或被滥用刷流量时，一键止血 ——
 * 停用该上游上的**所有**渠道，并把它们的调用密钥转掉（客户端手里的
 * 旧 key 立刻失效）。
 *
 * 这是影响面很大的操作，所以必须二次确认，并明确告知会波及多少渠道。
 */
export function BlockUpstreamButton(props: {
  upstream: string
  channels: number
  users: number
}) {
  const { t } = useTranslation()
  const queryClient = useQueryClient()
  const [confirmOpen, setConfirmOpen] = useState(false)

  // 封禁是重操作 —— 需要注入中心的运营授权 + 风控封号授权，两者缺一不可。
  const currentUser = useAuthStore((state) => state.auth.user)
  const canOperate = hasPermission(currentUser, 'injection', 'operate')
  const canBan = hasPermission(currentUser, 'risk_ban', 'ban')
  if (!canOperate || !canBan) {
    return null
  }

  const mutation = useMutation({
    mutationFn: () => blockWildMonkeyUpstream(props.upstream),
    onSuccess: (res) => {
      if (res.success) {
        toast.success(
          t('Disabled {{channels}} channels on this upstream', {
            channels: res.data?.channels_disabled ?? 0,
          })
        )
        setConfirmOpen(false)
        void queryClient.invalidateQueries({ queryKey: ['wild-monkey-ops'] })
      } else {
        toast.error(res.message || t('Failed to block upstream'))
      }
    },
    onError: () => toast.error(t('Failed to block upstream')),
  })

  return (
    <>
      <Button
        size='sm'
        variant='ghost'
        className='text-muted-foreground hover:text-destructive h-6 shrink-0 px-1.5 text-[11px]'
        disabled={mutation.isPending}
        onClick={() => setConfirmOpen(true)}
      >
        <Ban className='size-3' aria-hidden='true' />
        {t('Block upstream')}
      </Button>

      <ConfirmDialog
        open={confirmOpen}
        onOpenChange={setConfirmOpen}
        title={t('Block this upstream?')}
        desc={t(
          'This disables all {{channels}} channels pointing at {{upstream}} (owned by {{users}} users) and rotates their access keys, so clients using the old keys stop working immediately.',
          {
            channels: props.channels,
            upstream: props.upstream,
            users: props.users,
          }
        )}
        destructive
        isLoading={mutation.isPending}
        confirmText={t('Block upstream')}
        handleConfirm={() => mutation.mutate()}
      />
    </>
  )
}
