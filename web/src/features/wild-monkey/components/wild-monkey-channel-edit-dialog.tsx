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
import { Loader2 } from 'lucide-react'
import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { Dialog } from '@/components/dialog'
import { Button } from '@/components/ui/button'
import { Label } from '@/components/ui/label'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { Switch } from '@/components/ui/switch'
import { Textarea } from '@/components/ui/textarea'

import {
  updateWildMonkeyChannel,
  type WildMonkeyChannelView,
  type WildMonkeyPreset,
  type WildMonkeyStripMode,
} from '../api'

/** INJECT_MODE_LABELS 注入方式 → i18n key。 */
const INJECT_MODE_LABELS: Record<string, string> = {
  none: 'Do not inject',
  append: 'Append to the system prompt',
  separate: 'Add as a separate system message',
  replace: 'Replace the system prompt entirely',
}

/** INJECT_MODE_HINTS 注入方式的补充说明 → i18n key。 */
const INJECT_MODE_HINTS: Record<string, string> = {
  none: 'Only the platform rules are stripped; nothing is added.',
  append: 'The stripped prompt is kept and your text is appended to it.',
  separate: 'Your text becomes its own system message after the original one.',
  replace: 'The original system prompt is dropped and only your text is sent.',
}

/**
 * WildMonkeyChannelEditDialog 编辑渠道的提示词处理与注入词。
 *
 * 渠道建好之后，注入词往往还要改 —— 这个弹窗就是干这个的。
 * 上游地址与上游 Key 不在这里改（Key 一旦改动就是另一件事了）。
 */
export function WildMonkeyChannelEditDialog(props: {
  channel: WildMonkeyChannelView | null
  stripModes: WildMonkeyStripMode[]
  presets: WildMonkeyPreset[]
  open: boolean
  onOpenChange: (open: boolean) => void
  onSaved: () => void
}) {
  const { t } = useTranslation()
  const [stripMode, setStripMode] = useState('security')
  const [injectMode, setInjectMode] = useState('none')
  const [injectPrompt, setInjectPrompt] = useState('')
  const [presetId, setPresetId] = useState(0)
  const [debugCapture, setDebugCapture] = useState(false)

  // 打开时载入渠道当前配置。
  useEffect(() => {
    if (props.open && props.channel) {
      setStripMode(props.channel.strip_mode || 'security')
      setInjectMode(props.channel.inject_mode || 'none')
      setInjectPrompt(props.channel.inject_prompt || '')
      setPresetId(props.channel.preset_id || 0)
      setDebugCapture(!!props.channel.debug_capture)
    }
  }, [props.open, props.channel])

  const saveMutation = useMutation({
    mutationFn: () => {
      if (!props.channel) throw new Error('no channel')
      return updateWildMonkeyChannel(props.channel.id, {
        strip_mode: stripMode,
        inject_mode: injectMode,
        inject_prompt: injectPrompt,
        preset_id: presetId,
        debug_capture: debugCapture,
      })
    },
    onSuccess: (res) => {
      if (res.success) {
        toast.success(t('Channel updated'))
        props.onOpenChange(false)
        props.onSaved()
      } else {
        toast.error(res.message || t('Failed to update channel'))
      }
    },
    onError: () => toast.error(t('Failed to update channel')),
  })

  const paragraphCount = injectPrompt
    .split(/\n\s*\n/)
    .filter((p) => p.trim()).length

  return (
    <Dialog
      open={props.open}
      onOpenChange={props.onOpenChange}
      title={t('Edit channel')}
      description={t(
        'Adjust how the platform prompt is handled and what gets injected.'
      )}
      contentClassName='sm:max-w-lg'
      contentHeight='auto'
      bodyClassName='space-y-4'
    >
      <div className='space-y-2'>
        <Label htmlFor='wm-edit-strip'>{t('System prompt handling')}</Label>
        <Select
          value={stripMode}
          onValueChange={(v) => setStripMode(v ?? 'security')}
        >
          <SelectTrigger id='wm-edit-strip'>
            <SelectValue>
              {t(
                props.stripModes.find((m) => m.value === stripMode)?.label ||
                  'System prompt handling'
              )}
            </SelectValue>
          </SelectTrigger>
          <SelectContent>
            {props.stripModes.map((m) => (
              <SelectItem key={m.value || 'none'} value={m.value || 'none'}>
                {t(m.label)}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>

      <div className='space-y-2'>
        <Label htmlFor='wm-edit-inject-mode'>{t('Inject prompt')}</Label>
        <Select
          value={injectMode}
          onValueChange={(v) => setInjectMode(v ?? 'none')}
        >
          <SelectTrigger id='wm-edit-inject-mode'>
            <SelectValue>
              {t(INJECT_MODE_LABELS[injectMode] ?? injectMode)}
            </SelectValue>
          </SelectTrigger>
          <SelectContent>
            <SelectItem value='none'>{t(INJECT_MODE_LABELS.none)}</SelectItem>
            <SelectItem value='append'>{t(INJECT_MODE_LABELS.append)}</SelectItem>
            <SelectItem value='separate'>{t(INJECT_MODE_LABELS.separate)}</SelectItem>
            <SelectItem value='replace'>{t(INJECT_MODE_LABELS.replace)}</SelectItem>
          </SelectContent>
        </Select>
        <p className='text-muted-foreground text-xs'>
          {t(INJECT_MODE_HINTS[injectMode] ?? '')}
        </p>
      </div>

      {/* 内置提示词：运营配好的成品，单选替代自己的注入词（不叠加）。 */}
      {props.presets.length > 0 && (
        <div className='space-y-2'>
          <Label htmlFor='wm-edit-preset'>{t('Built-in prompts')}</Label>
          <Select
            value={String(presetId)}
            onValueChange={(v) => setPresetId(Number(v ?? 0))}
          >
            <SelectTrigger id='wm-edit-preset'>
              <SelectValue>
                {presetId > 0
                  ? (props.presets.find((p) => p.id === presetId)?.name ??
                    String(presetId))
                  : t('Not using a built-in prompt')}
              </SelectValue>
            </SelectTrigger>
            <SelectContent>
              <SelectItem value='0'>
                {t('Not using a built-in prompt')}
              </SelectItem>
              {props.presets.map((p) => (
                <SelectItem key={p.id} value={String(p.id)}>
                  {p.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          {presetId > 0 && (
            <p className='text-muted-foreground text-xs'>
              {t(
                'The built-in prompt replaces your own prompt text. Only one can be used at a time.'
              )}
            </p>
          )}
        </div>
      )}

      {injectMode !== 'none' && presetId === 0 && (
        <div className='space-y-2'>
          <Label htmlFor='wm-edit-inject-prompt'>{t('Prompt text')}</Label>
          <Textarea
            id='wm-edit-inject-prompt'
            value={injectPrompt}
            onChange={(e) => setInjectPrompt(e.target.value)}
            placeholder={t(
              'Leave a blank line between paragraphs — each paragraph becomes its own system message.'
            )}
            rows={6}
          />
          <p className='text-muted-foreground text-xs'>
            {t('{{count}} paragraph(s)', { count: paragraphCount })}
          </p>
        </div>
      )}

      {/* 调试模式：抓请求体/响应体存库，用户自己排查用。默认关闭。 */}
      <div className='flex items-start justify-between gap-4 rounded-md border p-3'>
        <div className='min-w-0 flex-1 space-y-1'>
          <Label htmlFor='wm-edit-debug' className='cursor-pointer'>
            {t('Debug mode')}
          </Label>
          <p className='text-muted-foreground text-xs'>
            {t(
              'Capture request and response bodies into the database for 7 days, so you can inspect what was sent and what came back.'
            )}
          </p>
        </div>
        <Switch
          id='wm-edit-debug'
          checked={debugCapture}
          onCheckedChange={(v) => setDebugCapture(!!v)}
        />
      </div>

      <div className='flex justify-end gap-2'>
        <Button
          size='sm'
          variant='outline'
          onClick={() => props.onOpenChange(false)}
        >
          {t('Cancel')}
        </Button>
        <Button
          size='sm'
          onClick={() => saveMutation.mutate()}
          disabled={saveMutation.isPending}
        >
          {saveMutation.isPending && (
            <Loader2 className='size-3.5 animate-spin' aria-hidden='true' />
          )}
          {t('Save')}
        </Button>
      </div>
    </Dialog>
  )
}
