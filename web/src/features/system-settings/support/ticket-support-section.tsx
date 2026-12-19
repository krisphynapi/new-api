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
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Bot, Save } from 'lucide-react'
import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Switch } from '@/components/ui/switch'
import { Textarea } from '@/components/ui/textarea'
import { handleServerError } from '@/lib/handle-server-error'
import { hasPermission } from '@/lib/admin-permissions'
import { useAuthStore } from '@/stores/auth-store'

import { api } from '@/lib/api'
import { KnowledgeManager } from '@/features/tickets/admin/components/knowledge-manager'

/** 机器人配置（ticket_setting.*）。 */
interface TicketBotSettings {
  'ticket_setting.enabled': boolean
  'ticket_setting.base_url': string
  'ticket_setting.api_key': string
  'ticket_setting.model': string
  'ticket_setting.system_prompt': string
  'ticket_setting.knowledge_top_k': number
  'ticket_setting.auto_reply_enabled': boolean
  'ticket_setting.timeout_seconds': number
  'ticket_setting.temperature': number
  'ticket_setting.max_tokens': number
}

const DEFAULT_BOT_SETTINGS: TicketBotSettings = {
  'ticket_setting.enabled': false,
  'ticket_setting.base_url': '',
  'ticket_setting.api_key': '',
  'ticket_setting.model': 'gpt-4o-mini',
  'ticket_setting.system_prompt': '',
  'ticket_setting.knowledge_top_k': 3,
  'ticket_setting.auto_reply_enabled': true,
  'ticket_setting.timeout_seconds': 30,
  'ticket_setting.temperature': 0.2,
  'ticket_setting.max_tokens': 800,
}

function toBool(value: unknown, fallback: boolean): boolean {
  if (typeof value === 'boolean') return value
  if (typeof value === 'string') return value === 'true'
  return fallback
}

function toNumber(value: unknown, fallback: number): number {
  const parsed = typeof value === 'number' ? value : Number(value)
  return Number.isFinite(parsed) ? parsed : fallback
}

/**
 * 工单与机器人设置（spec 315）。
 *
 * 机器人的推理接口完全由站长配置：可以指向站内 OpenAI 兼容接口，也可以
 * 指向站外的任意服务；知识库同样由站长自行维护。
 */
export function TicketSupportSection() {
  const { t } = useTranslation()
  const queryClient = useQueryClient()
  const currentUser = useAuthStore((state) => state.auth.user)
  const canWrite = hasPermission(currentUser, 'ticket', 'write')
  const canReadKnowledge = hasPermission(currentUser, 'ticket', 'read')

  const [settings, setSettings] = useState<TicketBotSettings>(
    DEFAULT_BOT_SETTINGS
  )
  const [apiKeyVisible, setApiKeyVisible] = useState(false)
  /**
   * 后端 /api/option/ 不会回显敏感键（ticket_setting.api_key 命中 api_key
   * 后缀过滤），所以读取不到明文。这里记录「是否已配置」，
   * 用于提示用户留空表示保持原值，而不是把已保存的密钥清掉。
   */
  const [apiKeyConfigured, setApiKeyConfigured] = useState(false)

  const optionsQuery = useQuery({
    queryKey: ['ticket', 'settings'],
    queryFn: async () => {
      const res = await api.get<{
        success: boolean
        data?: Array<{ key?: string; value?: string }>
      }>('/api/option/')
      // /api/option/ 返回的是 { success, message, data: [...] }，
      // 直接用 res.data 当数组会在渲染时抛
      // "optionsQuery.data.map is not a function"，导致整个设置页白屏。
      return Array.isArray(res.data?.data) ? res.data.data : []
    },
    staleTime: 30_000,
  })

  useEffect(() => {
    if (!optionsQuery.data) return
    const map = new Map(
      optionsQuery.data.map((item) => [item.key ?? '', item.value ?? ''])
    )
    // api_key 不会出现在 /api/option/ 的返回里；用后端提供的标志位判断。
    setApiKeyConfigured(map.get('ticket_setting.api_key_configured') === 'true')
    setSettings({
      'ticket_setting.enabled': toBool(
        map.get('ticket_setting.enabled'),
        DEFAULT_BOT_SETTINGS['ticket_setting.enabled']
      ),
      'ticket_setting.base_url':
        map.get('ticket_setting.base_url') ??
        DEFAULT_BOT_SETTINGS['ticket_setting.base_url'],
      'ticket_setting.api_key':
        map.get('ticket_setting.api_key') ??
        DEFAULT_BOT_SETTINGS['ticket_setting.api_key'],
      'ticket_setting.model':
        map.get('ticket_setting.model') ??
        DEFAULT_BOT_SETTINGS['ticket_setting.model'],
      'ticket_setting.system_prompt':
        map.get('ticket_setting.system_prompt') ??
        DEFAULT_BOT_SETTINGS['ticket_setting.system_prompt'],
      'ticket_setting.knowledge_top_k': toNumber(
        map.get('ticket_setting.knowledge_top_k'),
        DEFAULT_BOT_SETTINGS['ticket_setting.knowledge_top_k']
      ),
      'ticket_setting.auto_reply_enabled': toBool(
        map.get('ticket_setting.auto_reply_enabled'),
        DEFAULT_BOT_SETTINGS['ticket_setting.auto_reply_enabled']
      ),
      'ticket_setting.timeout_seconds': toNumber(
        map.get('ticket_setting.timeout_seconds'),
        DEFAULT_BOT_SETTINGS['ticket_setting.timeout_seconds']
      ),
      'ticket_setting.temperature': toNumber(
        map.get('ticket_setting.temperature'),
        DEFAULT_BOT_SETTINGS['ticket_setting.temperature']
      ),
      'ticket_setting.max_tokens': toNumber(
        map.get('ticket_setting.max_tokens'),
        DEFAULT_BOT_SETTINGS['ticket_setting.max_tokens']
      ),
    })
  }, [optionsQuery.data])

  const saveMutation = useMutation({
    mutationFn: async () => {
      for (const [key, value] of Object.entries(settings)) {
        // api_key 不会回显，输入框留空表示「保持已保存的密钥」，
        // 直接提交空串会把已配置的密钥清掉。
        if (key === 'ticket_setting.api_key' && value === '') {
          continue
        }
        await api.put('/api/option/', { key, value })
      }
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['ticket'] })
      toast.success(t('Setting updated successfully'))
    },
    onError: (error: Error) =>
      handleServerError(error, t('Failed to update setting')),
  })

  const update = <K extends keyof TicketBotSettings>(
    key: K,
    value: TicketBotSettings[K]
  ) => {
    setSettings((prev) => ({ ...prev, [key]: value }))
  }

  return (
    <div className='flex flex-col gap-6'>
      <section className='flex flex-col gap-4'>
        <div className='flex items-center gap-2'>
          <Bot className='size-4' aria-hidden='true' />
          <h3 className='text-sm font-medium'>{t('Support bot')}</h3>
        </div>
        <p className='text-muted-foreground text-xs'>
          {t(
            'The bot uses the API you configure here and only answers from the knowledge base below.'
          )}
        </p>

        <div className='flex items-center justify-between rounded-lg border px-3 py-2'>
          <Label htmlFor='bot-enabled'>{t('Enable support bot')}</Label>
          <Switch
            id='bot-enabled'
            checked={settings['ticket_setting.enabled']}
            onCheckedChange={(checked) =>
              update('ticket_setting.enabled', checked)
            }
            disabled={!canWrite}
          />
        </div>

        <div className='flex flex-col gap-2'>
          <Label htmlFor='bot-base-url'>{t('API base URL')}</Label>
          <Input
            id='bot-base-url'
            value={settings['ticket_setting.base_url']}
            onChange={(event) =>
              update('ticket_setting.base_url', event.target.value)
            }
            placeholder='https://api.example.com/v1'
            disabled={!canWrite}
          />
        </div>

        <div className='flex flex-col gap-2'>
          <Label htmlFor='bot-api-key'>{t('API key')}</Label>
          <div className='flex items-center gap-2'>
            <Input
              id='bot-api-key'
              type={apiKeyVisible ? 'text' : 'password'}
              value={settings['ticket_setting.api_key']}
              onChange={(event) =>
                update('ticket_setting.api_key', event.target.value)
              }
              placeholder={
                apiKeyConfigured
                  ? t('Leave blank to keep the current key')
                  : t('Enter the API key')
              }
              disabled={!canWrite}
            />
            <Button
              type='button'
              size='sm'
              variant='outline'
              onClick={() => setApiKeyVisible((visible) => !visible)}
            >
              {apiKeyVisible ? t('Hide') : t('Show')}
            </Button>
          </div>
          {apiKeyConfigured && (
            <p className='text-muted-foreground text-xs'>
              {t('A key is already configured. It is not shown for security reasons.')}
            </p>
          )}
        </div>

        <div className='flex flex-col gap-2'>
          <Label htmlFor='bot-model'>{t('Model')}</Label>
          <Input
            id='bot-model'
            value={settings['ticket_setting.model']}
            onChange={(event) =>
              update('ticket_setting.model', event.target.value)
            }
            disabled={!canWrite}
          />
        </div>

        <div className='flex flex-col gap-2'>
          <Label htmlFor='bot-prompt'>{t('System prompt')}</Label>
          <Textarea
            id='bot-prompt'
            rows={4}
            value={settings['ticket_setting.system_prompt']}
            onChange={(event) =>
              update('ticket_setting.system_prompt', event.target.value)
            }
            disabled={!canWrite}
          />
        </div>

        <div className='grid gap-4 sm:grid-cols-2'>
          <div className='flex flex-col gap-2'>
            <Label htmlFor='bot-top-k'>{t('Knowledge entries to retrieve')}</Label>
            <Input
              id='bot-top-k'
              type='number'
              min={1}
              max={10}
              value={settings['ticket_setting.knowledge_top_k']}
              onChange={(event) =>
                update('ticket_setting.knowledge_top_k', Number(event.target.value))
              }
              disabled={!canWrite}
            />
          </div>
          <div className='flex flex-col gap-2'>
            <Label htmlFor='bot-timeout'>{t('Timeout (seconds)')}</Label>
            <Input
              id='bot-timeout'
              type='number'
              min={5}
              max={180}
              value={settings['ticket_setting.timeout_seconds']}
              onChange={(event) =>
                update('ticket_setting.timeout_seconds', Number(event.target.value))
              }
              disabled={!canWrite}
            />
          </div>
        </div>

        <div className='flex items-center justify-between rounded-lg border px-3 py-2'>
          <div className='flex flex-col gap-0.5'>
            <Label htmlFor='bot-auto-reply'>
              {t('Reply automatically when a ticket is created')}
            </Label>
            <span className='text-muted-foreground text-xs'>
              {t('The bot answers first; a human still handles the ticket.')}
            </span>
          </div>
          <Switch
            id='bot-auto-reply'
            checked={settings['ticket_setting.auto_reply_enabled']}
            onCheckedChange={(checked) =>
              update('ticket_setting.auto_reply_enabled', checked)
            }
            disabled={!canWrite}
          />
        </div>

        <div className='flex justify-end'>
          <Button
            type='button'
            onClick={() => saveMutation.mutate()}
            disabled={!canWrite || saveMutation.isPending}
          >
            <Save data-icon='inline-start' />
            {saveMutation.isPending ? t('Saving…') : t('Save Changes')}
          </Button>
        </div>
      </section>

      <section className='flex flex-col gap-3'>
        <h3 className='text-sm font-medium'>{t('Knowledge base')}</h3>
        <p className='text-muted-foreground text-xs'>
          {t(
            'These entries are the only facts the support bot may use. Keep them short and concrete.'
          )}
        </p>
        {canReadKnowledge && <KnowledgeManager canWrite={canWrite} />}
      </section>
    </div>
  )
}
