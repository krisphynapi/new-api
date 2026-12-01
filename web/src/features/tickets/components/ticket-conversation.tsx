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
import { Bot, Send, User } from 'lucide-react'
import { useTranslation } from 'react-i18next'

import { Button } from '@/components/ui/button'
import { ScrollArea } from '@/components/ui/scroll-area'
import { Textarea } from '@/components/ui/textarea'
import { cn } from '@/lib/utils'

import type { TicketMessage } from '../api'

type TicketConversationProps = {
  messages: TicketMessage[]
  /** 当前用户 id，用于区分「我的消息」与「管理员回复」。 */
  currentUserId: number
  reply: string
  onReplyChange: (value: string) => void
  onSubmit: () => void
  submitting: boolean
  /** 工单已关闭时禁止继续追问。 */
  closed: boolean
}

export function TicketConversation(props: TicketConversationProps) {
  const { t } = useTranslation()

  return (
    <div className='flex min-h-0 flex-1 flex-col gap-3'>
      <ScrollArea className='min-h-0 flex-1 pr-3'>
        <div className='flex flex-col gap-3'>
          {props.messages.map((message) => {
            const fromBot = message.author_kind === 'bot'
            const fromMe =
              !fromBot && message.author_id === props.currentUserId
            let avatarClass = 'bg-muted text-muted-foreground'
            if (fromBot) avatarClass = 'bg-primary/10 text-primary'
            else if (fromMe) {
              avatarClass =
                'bg-emerald-500/10 text-emerald-600 dark:text-emerald-400'
            }
            const bubbleClass = fromMe
              ? 'bg-primary text-primary-foreground'
              : 'bg-muted/60 text-foreground'
            let authorLabel = message.author_name || t('Administrator')
            if (fromBot) authorLabel = t('Support bot')
            else if (fromMe) authorLabel = t('You')
            return (
              <div
                key={message.id}
                className={cn(
                  'flex gap-2',
                  fromMe ? 'flex-row-reverse' : 'flex-row'
                )}
              >
                <div
                  className={cn(
                    'flex size-8 shrink-0 items-center justify-center rounded-full',
                    avatarClass
                  )}
                >
                  {fromBot ? (
                    <Bot className='size-4' aria-hidden='true' />
                  ) : (
                    <User className='size-4' aria-hidden='true' />
                  )}
                </div>
                <div
                  className={cn(
                    'max-w-[80%] rounded-lg px-3 py-2 text-sm',
                    bubbleClass
                  )}
                >
                  <p className='mb-1 text-[11px] font-medium opacity-70'>
                    {authorLabel}
                    {fromBot && message.bot_matched > 0
                      ? ` · ${t('{{count}} knowledge entries matched', {
                          count: message.bot_matched,
                        })}`
                      : ''}
                  </p>
                  <p className='whitespace-pre-wrap break-words'>
                    {message.content}
                  </p>
                </div>
              </div>
            )
          })}
        </div>
      </ScrollArea>

      <div className='flex flex-col gap-2'>
        <Textarea
          value={props.reply}
          onChange={(event) => props.onReplyChange(event.target.value)}
          placeholder={
            props.closed
              ? t('This ticket is closed')
              : t('Reply to this ticket…')
          }
          disabled={props.closed}
          rows={3}
        />
        <div className='flex justify-end'>
          <Button
            type='button'
            size='sm'
            onClick={props.onSubmit}
            disabled={
              props.closed ||
              props.submitting ||
              props.reply.trim().length === 0
            }
          >
            <Send data-icon='inline-start' />
            {props.submitting ? t('Sending…') : t('Send reply')}
          </Button>
        </div>
      </div>
    </div>
  )
}
