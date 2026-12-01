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
import { useMutation } from '@tanstack/react-query'
import { Braces, Bug, KeyRound, Pencil, Trash2 } from 'lucide-react'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { ConfirmDialog } from '@/components/confirm-dialog'
import { CopyButton } from '@/components/copy-button'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { formatQuotaWithCurrency } from '@/lib/currency'
import { formatNumber } from '@/lib/format'

import {
  deleteWildMonkeyChannel,
  rotateWildMonkeyKey,
  type WildMonkeyChannelView,
  type WildMonkeyPreset,
  type WildMonkeyStripMode,
} from '../api'
import { WildMonkeyCapturesDialog } from './wild-monkey-captures-dialog'
import { WildMonkeyChannelEditDialog } from './wild-monkey-channel-edit-dialog'
import { WildMonkeyRulesDialog } from './wild-monkey-rules-dialog'
import { formatBytes } from '../lib/format-bytes'

/** WildMonkeyChannelRow 单个渠道的行：状态、用量、密钥管理、删除。 */
export function WildMonkeyChannelRow(props: {
  channel: WildMonkeyChannelView
  stripModes: WildMonkeyStripMode[]
  presets: WildMonkeyPreset[]
  onChanged: () => void
}) {
  const { t } = useTranslation()
  const [issuedKey, setIssuedKey] = useState('')
  const [confirmOpen, setConfirmOpen] = useState(false)
  const [editOpen, setEditOpen] = useState(false)
  const [rulesOpen, setRulesOpen] = useState(false)
  const [capturesOpen, setCapturesOpen] = useState(false)

  const rotateMutation = useMutation({
    mutationFn: () => rotateWildMonkeyKey(props.channel.id),
    onSuccess: (res) => {
      if (res.success && res.data?.access_key) {
        setIssuedKey(res.data.access_key)
        toast.success(t('New access key generated'))
        props.onChanged()
      } else {
        toast.error(res.message || t('Failed to generate key'))
      }
    },
    onError: () => toast.error(t('Failed to generate key')),
  })

  const deleteMutation = useMutation({
    mutationFn: () => deleteWildMonkeyChannel(props.channel.id),
    onSuccess: (res) => {
      if (res.success) {
        toast.success(t('Channel deleted'))
        setConfirmOpen(false)
        props.onChanged()
      } else {
        toast.error(res.message || t('Failed to delete channel'))
      }
    },
    onError: () => toast.error(t('Failed to delete channel')),
  })

  const totalBytes = props.channel.traffic_in + props.channel.traffic_out

  return (
    <div className='space-y-2 rounded-lg border p-3 text-xs'>
      <div className='flex flex-wrap items-center gap-2'>
        <span className='font-medium'>{props.channel.name}</span>
        <Badge variant={props.channel.enabled ? 'default' : 'secondary'}>
          {props.channel.enabled ? t('Enabled') : t('Disabled')}
        </Badge>
        <span className='text-muted-foreground font-mono'>
          {props.channel.upstream}
        </span>
        {props.channel.key_hint ? (
          <span className='text-muted-foreground'>
            {t('Upstream key')}: ****{props.channel.key_hint}
          </span>
        ) : null}
        {props.channel.debug_capture ? (
          <Badge variant='outline' className='gap-1'>
            <Bug className='size-3' aria-hidden='true' />
            {t('Debug mode')}
          </Badge>
        ) : null}
      </div>

      <div className='text-muted-foreground flex flex-wrap gap-3'>
        <span>
          {t('Requests')}: {formatNumber(props.channel.requests)}
        </span>
        <span>
          {t('Traffic')}: {formatBytes(totalBytes)}
        </span>
        <span>
          {t('Charged')}: {formatQuotaWithCurrency(props.channel.quota_used)}
        </span>
      </div>

      <div className='flex flex-wrap items-center gap-2'>
        <span className='text-muted-foreground'>
          {t('Access key')}:{' '}
          <span className='font-mono'>{props.channel.access_key}…</span>
        </span>
        <CopyButton
          value={props.channel.access_key}
          size='icon'
          variant='ghost'
          tooltip={t('Copy access key prefix')}
        />
        <Button
          size='sm'
          variant='outline'
          className='h-7 text-xs'
          onClick={() => setRulesOpen(true)}
        >
          <Braces className='size-3' aria-hidden='true' />
          {t('Request mapping')}
        </Button>
        <Button
          size='sm'
          variant='outline'
          className='h-7 text-xs'
          onClick={() => setCapturesOpen(true)}
        >
          <Bug className='size-3' aria-hidden='true' />
          {t('Captures')}
        </Button>
        <Button
          size='sm'
          variant='outline'
          className='h-7 text-xs'
          onClick={() => setEditOpen(true)}
        >
          <Pencil className='size-3' aria-hidden='true' />
          {t('Edit')}
        </Button>
        <Button
          size='sm'
          variant='outline'
          className='h-7 text-xs'
          disabled={rotateMutation.isPending}
          onClick={() => rotateMutation.mutate()}
        >
          <KeyRound className='size-3' aria-hidden='true' />
          {t('Regenerate')}
        </Button>
        <Button
          size='sm'
          variant='ghost'
          className='text-destructive ml-auto h-7 text-xs'
          onClick={() => setConfirmOpen(true)}
        >
          <Trash2 className='size-3' aria-hidden='true' />
          {t('Delete')}
        </Button>
      </div>

      {issuedKey && (
        <div className='bg-muted/40 flex flex-wrap items-center gap-2 rounded-md p-2'>
          <code className='min-w-0 flex-1 break-all font-mono'>{issuedKey}</code>
          <CopyButton value={issuedKey} size='sm' variant='outline' />
          <Button
            size='sm'
            variant='ghost'
            className='h-7 text-xs'
            onClick={() => setIssuedKey('')}
          >
            {t('Hide')}
          </Button>
        </div>
      )}

      <WildMonkeyChannelEditDialog
        channel={props.channel}
        stripModes={props.stripModes}
        presets={props.presets}
        open={editOpen}
        onOpenChange={setEditOpen}
        onSaved={props.onChanged}
      />

      <WildMonkeyRulesDialog
        channelId={props.channel.id}
        channelName={props.channel.name}
        open={rulesOpen}
        onOpenChange={setRulesOpen}
      />

      <WildMonkeyCapturesDialog
        channelId={props.channel.id}
        channelName={props.channel.name}
        open={capturesOpen}
        onOpenChange={setCapturesOpen}
      />

      <ConfirmDialog
        open={confirmOpen}
        onOpenChange={setConfirmOpen}
        title={t('Delete channel')}
        desc={t(
          'Deleting a channel immediately invalidates its access key. Clients using it will stop working.'
        )}
        destructive
        isLoading={deleteMutation.isPending}
        confirmText={t('Delete')}
        handleConfirm={() => deleteMutation.mutate()}
      />
    </div>
  )
}
