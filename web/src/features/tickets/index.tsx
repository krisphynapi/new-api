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
import { Bot, LifeBuoy, MessageSquarePlus } from 'lucide-react'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { SectionPageLayout } from '@/components/layout'
import { Button } from '@/components/ui/button'
import { EmptyState } from '@/components/empty-state'
import { LoadingState } from '@/components/loading-state'
import { Separator } from '@/components/ui/separator'
import { cn } from '@/lib/utils'
import { useAuthStore } from '@/stores/auth-store'

import {
  askBot,
  closeTicket,
  createTicket,
  getTicket,
  listTickets,
  replyTicket,
  type BotAnswer,
  type TicketCategory,
  type TicketDetail,
} from './api'
import { TicketConversation } from './components/ticket-conversation'
import { TicketCreateDialog } from './components/ticket-create-dialog'
import { TicketStatusBadge } from './components/ticket-status-badge'

const PAGE_SIZE = 50

/** 用户工单（spec 315）：建单、追问、看进度；可先让机器人回答。 */
export function Tickets() {
  const { t } = useTranslation()
  const queryClient = useQueryClient()
  const currentUserId = useAuthStore((state) => state.auth.user?.id ?? 0)

  const [selectedId, setSelectedId] = useState<number | null>(null)
  const [reply, setReply] = useState('')
  const [createOpen, setCreateOpen] = useState(false)
  const [subject, setSubject] = useState('')
  const [category, setCategory] = useState<TicketCategory>('other')
  const [content, setContent] = useState('')
  const [requestId, setRequestId] = useState('')
  const [occurredAt, setOccurredAt] = useState<Date | undefined>(undefined)
  const [images, setImages] = useState<string[]>([])
  const [askBotOnCreate, setAskBotOnCreate] = useState(true)
  const [botAnswer, setBotAnswer] = useState<BotAnswer | null>(null)
  const [botQuestion, setBotQuestion] = useState('')

  const listQuery = useQuery({
    queryKey: ['tickets', 'list'],
    queryFn: () => listTickets({ size: PAGE_SIZE }),
    staleTime: 15_000,
  })

  const detailQuery = useQuery({
    queryKey: ['tickets', 'detail', selectedId],
    queryFn: () => getTicket(selectedId as number),
    enabled: selectedId !== null,
    staleTime: 5_000,
  })

  const invalidate = () => {
    void queryClient.invalidateQueries({ queryKey: ['tickets'] })
  }

  const createMutation = useMutation({
    mutationFn: () =>
      createTicket({
        subject,
        category,
        content,
        request_id: requestId,
        occurred_at: occurredAt ? Math.floor(occurredAt.getTime() / 1000) : 0,
        images,
        ask_bot: askBotOnCreate,
      }),
    onSuccess: (created) => {
      setCreateOpen(false)
      setSubject('')
      setContent('')
      setRequestId('')
      setOccurredAt(undefined)
      setImages([])
      setSelectedId(created.id)
      invalidate()
      toast.success(t('Ticket created'))
    },
    onError: () => toast.error(t('Failed to create ticket')),
  })

  const replyMutation = useMutation({
    mutationFn: async () => {
      if (selectedId === null) return
      await replyTicket(selectedId, reply)
    },
    onSuccess: () => {
      setReply('')
      invalidate()
    },
    onError: () => toast.error(t('Failed to send reply')),
  })

  const closeMutation = useMutation({
    mutationFn: async () => {
      if (selectedId === null) return
      await closeTicket(selectedId)
    },
    onSuccess: () => {
      invalidate()
      toast.success(t('Ticket closed'))
    },
    onError: () => toast.error(t('Failed to close ticket')),
  })

  const botMutation = useMutation({
    mutationFn: () => askBot(botQuestion),
    onSuccess: (answer) => {
      setBotAnswer(answer)
      setBotQuestion('')
    },
    onError: () => toast.error(t('The support bot is not available right now')),
  })

  const tickets = listQuery.data?.items ?? []
  const detail = detailQuery.data as TicketDetail | undefined
  const closed = detail?.status === 'closed' || detail?.status === 'resolved'

  const renderTicketList = () => {
    if (listQuery.isPending) {
      return <LoadingState className='py-6' />
    }
    if (tickets.length === 0) {
      return (
        <EmptyState
          title={t('No tickets yet')}
          description={t(
            'Create a ticket and the support team will get back to you.'
          )}
          icon={LifeBuoy}
        />
      )
    }
    return (
      <ul className='flex flex-col gap-2 lg:max-h-full lg:overflow-y-auto'>
        {tickets.map((ticket) => (
          <li key={ticket.id}>
            <button
              type='button'
              onClick={() => setSelectedId(ticket.id)}
              className={cn(
                'w-full rounded-lg border px-3 py-2 text-left transition hover:bg-accent',
                selectedId === ticket.id && 'border-primary bg-accent'
              )}
            >
              <span className='block truncate text-sm font-medium'>
                {ticket.subject}
              </span>
              <span className='mt-1 flex items-center gap-2'>
                <TicketStatusBadge status={ticket.status} />
                <span className='text-muted-foreground text-xs'>
                  #{ticket.id}
                </span>
              </span>
            </button>
          </li>
        ))}
      </ul>
    )
  }

  const renderTicketDetail = () => {
    if (selectedId === null) {
      return (
        <EmptyState
          title={t('Select a ticket')}
          description={t('Pick a ticket on the left to see the conversation.')}
          icon={LifeBuoy}
        />
      )
    }
    if (detailQuery.isPending) {
      return <LoadingState className='py-6' />
    }
    if (!detail) {
      return (
        <EmptyState
          title={t('Ticket not found')}
          description={t('This ticket may have been removed.')}
          icon={LifeBuoy}
        />
      )
    }
    return (
      <>
        <div className='mb-3 flex flex-wrap items-center justify-between gap-2'>
          <div className='flex min-w-0 items-center gap-2'>
            <span className='truncate text-sm font-medium'>{detail.subject}</span>
            <TicketStatusBadge status={detail.status} />
          </div>
          {!closed && (
            <Button
              type='button'
              size='sm'
              variant='outline'
              onClick={() => closeMutation.mutate()}
              disabled={closeMutation.isPending}
            >
              {t('Close ticket')}
            </Button>
          )}
        </div>
        <TicketConversation
          messages={detail.messages}
          currentUserId={currentUserId}
          reply={reply}
          onReplyChange={setReply}
          onSubmit={() => replyMutation.mutate()}
          submitting={replyMutation.isPending}
          closed={closed}
        />
      </>
    )
  }

  return (
    <SectionPageLayout>
      <SectionPageLayout.Title>{t('Support tickets')}</SectionPageLayout.Title>
      <SectionPageLayout.Actions>
        <TicketCreateDialog
          trigger={
            <Button type='button' size='sm'>
              <MessageSquarePlus data-icon='inline-start' />
              {t('Create ticket')}
            </Button>
          }
          open={createOpen}
          onOpenChange={setCreateOpen}
          subject={subject}
          category={category}
          content={content}
          requestId={requestId}
          occurredAt={occurredAt}
          images={images}
          askBot={askBotOnCreate}
          onSubjectChange={setSubject}
          onCategoryChange={setCategory}
          onContentChange={setContent}
          onRequestIdChange={setRequestId}
          onOccurredAtChange={setOccurredAt}
          onImagesChange={setImages}
          onAskBotChange={setAskBotOnCreate}
          onSubmit={() => createMutation.mutate()}
          submitting={createMutation.isPending}
        />
      </SectionPageLayout.Actions>
      <SectionPageLayout.Content>
        <div className='flex h-full min-h-0 flex-col gap-4'>
          <div className='flex flex-col gap-3 rounded-lg border p-3'>
            <div className='flex items-center gap-2'>
              <Bot className='size-4' aria-hidden='true' />
              <span className='text-sm font-medium'>{t('Support bot')}</span>
            </div>
            <p className='text-muted-foreground text-xs'>
              {t(
                'The bot answers from the knowledge base. If it cannot help, it points you to a human.'
              )}
            </p>
            <div className='flex flex-col gap-2 sm:flex-row'>
              <input
                className='border-input h-9 w-full rounded-md border bg-transparent px-3 text-sm shadow-xs outline-none focus-visible:ring-2 focus-visible:ring-ring'
                value={botQuestion}
                onChange={(event) => setBotQuestion(event.target.value)}
                placeholder={t('Ask a question…')}
                aria-label={t('Ask the support bot')}
              />
              <Button
                type='button'
                size='sm'
                variant='secondary'
                onClick={() => botMutation.mutate()}
                disabled={
                  botMutation.isPending || botQuestion.trim().length === 0
                }
              >
                {botMutation.isPending ? t('Asking…') : t('Ask')}
              </Button>
            </div>
            {botAnswer && (
              <div className='bg-muted/50 rounded-md px-3 py-2 text-sm whitespace-pre-wrap'>
                {botAnswer.content}
                {botAnswer.sources.length > 0 && (
                  <p className='text-muted-foreground mt-2 text-[11px]'>
                    {t('Based on: {{sources}}', {
                      sources: botAnswer.sources.join('、'),
                    })}
                  </p>
                )}
              </div>
            )}
          </div>

          <Separator />

          <div className='flex min-h-0 flex-1 flex-col gap-3 lg:flex-row'>
            <div className='lg:w-72 lg:shrink-0'>
              {renderTicketList()}
            </div>

            <div className='flex min-h-0 flex-1 flex-col rounded-lg border p-3'>
              {renderTicketDetail()}
            </div>
          </div>
        </div>
      </SectionPageLayout.Content>

    </SectionPageLayout>
  )
}
