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
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { CopyButton } from '@/components/copy-button'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Switch } from '@/components/ui/switch'
import { Textarea } from '@/components/ui/textarea'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'

import {
  createWildMonkeyChannel,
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
 * WildMonkeyChannelForm 新建渠道表单。
 *
 * 上游 Key 用 password 输入框（不落到 DOM 明文可见），创建成功后
 * 一次性展示调用密钥并可复制 —— 之后不再完整显示。
 */
export function WildMonkeyChannelForm(props: {
  stripModes: WildMonkeyStripMode[]
  presets: WildMonkeyPreset[]
  onCreated: () => void
}) {
  const { t } = useTranslation()
  const [name, setName] = useState('')
  const [upstream, setUpstream] = useState('')
  const [upstreamKey, setUpstreamKey] = useState('')
  const [stripMode, setStripMode] = useState('security')
  const [injectPrompt, setInjectPrompt] = useState('')
  const [injectMode, setInjectMode] = useState('none')
  const [presetId, setPresetId] = useState(0)
  const [debugCapture, setDebugCapture] = useState(false)
  const [issuedKey, setIssuedKey] = useState('')

  const createMutation = useMutation({
    mutationFn: () =>
      createWildMonkeyChannel({
        name,
        upstream,
        upstream_key: upstreamKey,
        strip_mode: stripMode,
        inject_prompt: injectPrompt,
        inject_mode: injectMode,
        preset_id: presetId,
        debug_capture: debugCapture,
        allow_private_upstream: false,
      }),
    onSuccess: (res) => {
      if (res.success && res.data?.access_key) {
        setIssuedKey(res.data.access_key)
        toast.success(t('Channel created'))
        setName('')
        setUpstream('')
        setUpstreamKey('')
        setInjectPrompt('')
        setInjectMode('none')
        setPresetId(0)
        setDebugCapture(false)
        props.onCreated()
      } else {
        toast.error(res.message || t('Failed to create channel'))
      }
    },
    onError: () => toast.error(t('Failed to create channel')),
  })

  const currentMode = props.stripModes.find((m) => m.value === stripMode)

  return (
    <div className='bg-muted/20 space-y-4 rounded-lg border p-4'>
      <div className='grid gap-4 sm:grid-cols-2'>
        <div className='space-y-2'>
          <Label htmlFor='wm-ch-name'>{t('Channel name')}</Label>
          <Input
            id='wm-ch-name'
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder={t('My upstream')}
          />
        </div>
        <div className='space-y-2'>
          <Label htmlFor='wm-ch-upstream'>{t('Upstream URL')}</Label>
          <Input
            id='wm-ch-upstream'
            value={upstream}
            onChange={(e) => setUpstream(e.target.value)}
            placeholder='https://api.example.com/v1'
          />
        </div>
      </div>

      <div className='space-y-2'>
        <Label htmlFor='wm-ch-key'>{t('Upstream key')}</Label>
        <Input
          id='wm-ch-key'
          type='password'
          autoComplete='off'
          value={upstreamKey}
          onChange={(e) => setUpstreamKey(e.target.value)}
          placeholder='sk-...'
        />
        <p className='text-muted-foreground text-xs'>
          {t('Encrypted at rest. We only show you the last four characters.')}
        </p>
      </div>

      <div className='space-y-2'>
        <Label htmlFor='wm-ch-strip'>{t('System prompt handling')}</Label>
        <Select
          value={stripMode}
          onValueChange={(v) => setStripMode(v ?? 'security')}
        >
          <SelectTrigger id='wm-ch-strip'>
            <SelectValue>{t(currentMode?.label ?? stripMode)}</SelectValue>
          </SelectTrigger>
          <SelectContent>
            {props.stripModes.map((m) => (
              <SelectItem key={m.value || 'none'} value={m.value || 'none'}>
                {t(m.label)}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        {currentMode?.desc ? (
          <p className='text-muted-foreground text-xs'>{t(currentMode.desc)}</p>
        ) : null}
      </div>

      {/* ── 内置提示词：运营统一配置，用户单选 ──────────────────
          选中后用它替代本渠道自己的注入词（不叠加）。运营调好的成品，
          和用户临时写的内容堆在一起只会互相打架，所以做成单选。 */}
      {props.presets.length > 0 && (
        <div className='space-y-2'>
          <Label htmlFor='wm-ch-preset'>{t('Built-in prompts')}</Label>
          <Select
            value={String(presetId)}
            onValueChange={(v) => setPresetId(Number(v ?? 0))}
          >
            <SelectTrigger id='wm-ch-preset'>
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
          <p className='text-muted-foreground text-xs'>
            {presetId > 0
              ? t(
                  'The built-in prompt replaces your own prompt text below. Only one can be used at a time.'
                )
              : t('Curated by the operator and available to every user.')}
          </p>
        </div>
      )}

      {/* ── 注入词（spec 352） ────────────────────────────────
          平台注入段被剥离后，可以按渠道注入自己的提示词。
          多段用空行分隔，每段独立成一条 system message。 */}
      <div className='space-y-2'>
        <Label htmlFor='wm-ch-inject-mode'>{t('Inject prompt')}</Label>
        <Select
          value={injectMode}
          onValueChange={(v) => setInjectMode(v ?? 'none')}
        >
          <SelectTrigger id='wm-ch-inject-mode'>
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

        {injectMode !== 'none' && presetId === 0 && (
          <div className='space-y-2'>
            <Label htmlFor='wm-ch-inject-prompt'>{t('Prompt text')}</Label>
            <Textarea
              id='wm-ch-inject-prompt'
              value={injectPrompt}
              onChange={(e) => setInjectPrompt(e.target.value)}
              placeholder={t(
                'Leave a blank line between paragraphs — each paragraph becomes its own system message.'
              )}
              rows={5}
            />
            <p className='text-muted-foreground text-xs'>
              {t('{{count}} paragraph(s)', {
                count: injectPrompt.split(/\n\s*\n/).filter((p) => p.trim()).length,
              })}
            </p>
          </div>
        )}
      </div>

      {/* ── 调试模式 ──────────────────────────────────────────
          打开后这次调用的原始请求体、改写后发往上游的请求体、上游响应体
          会存进数据库（7 天过期），用户可以在面板里自己对照排查。
          默认关闭：抓包会占存储，也会把 prompt 原文落库，应该是显式选择。 */}
      <div className='flex items-start justify-between gap-4 rounded-md border p-3'>
        <div className='min-w-0 flex-1 space-y-1'>
          <Label htmlFor='wm-ch-debug' className='cursor-pointer'>
            {t('Debug mode')}
          </Label>
          <p className='text-muted-foreground text-xs'>
            {t(
              'Capture request and response bodies into the database for 7 days, so you can inspect what was sent and what came back.'
            )}
          </p>
        </div>
        <Switch
          id='wm-ch-debug'
          checked={debugCapture}
          onCheckedChange={(v) => setDebugCapture(!!v)}
        />
      </div>

      <Button
        size='sm'
        onClick={() => createMutation.mutate()}
        disabled={createMutation.isPending || !upstream.trim()}
      >
        {t('Create channel')}
      </Button>

      {issuedKey && (
        <div className='bg-background space-y-2 rounded-md border p-3'>
          <p className='text-muted-foreground'>
            {t('Copy this key now — it will not be shown again in full.')}
          </p>
          <div className='flex flex-wrap items-center gap-2'>
            <code className='min-w-0 flex-1 break-all font-mono'>{issuedKey}</code>
            <CopyButton value={issuedKey} size='sm' variant='outline' />
          </div>
        </div>
      )}
    </div>
  )
}
