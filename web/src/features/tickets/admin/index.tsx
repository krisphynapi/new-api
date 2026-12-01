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
import {
  Bug,
  CheckCircle2,
  CircleHelp,
  Clock3,
  Code2,
  CreditCard,
  Inbox,
  LifeBuoy,
  Lightbulb,
  LoaderCircle,
  MessageSquareWarning,
  Search,
  Sparkles,
  Timer,
  UserRound,
  type LucideIcon,
} from 'lucide-react'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { EmptyState } from '@/components/empty-state'
import { SectionPageLayout } from '@/components/layout'
import { LoadingState } from '@/components/loading-state'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs'
import dayjs from '@/lib/dayjs'
import { hasPermission } from '@/lib/admin-permissions'
import { cn } from '@/lib/utils'
import { useAuthStore } from '@/stores/auth-store'

import {
  adminGetTicket,
  adminListTickets,
  adminReplyTicket,
  adminUpdateTicketStatus,
  type TicketCategory,
  type TicketStatus,
  type TicketSummary,
} from '../api'
import { TicketConversation } from '../components/ticket-conversation'
import { TicketStatusBadge } from '../components/ticket-status-badge'
import { TICKET_CATEGORY_LABELS } from '../constants'

const PAGE_SIZE = 50

const STATUS_FILTERS: Array<TicketStatus | ''> = [
  '',
  'open',
  'processing',
  'resolved',
  'closed',
]

const CATEGORY_ICONS: Record<TicketCategory, LucideIcon> = {
  billing: CreditCard,
  account: UserRound,
  api: Code2,
  model: Sparkles,
  feature: Lightbulb,
  bug: Bug,
  complaint: MessageSquareWarning,
  other: CircleHelp,
}

function StatCard({
  icon: Icon,
  label,
  value,
  tone,
}: {
  icon: LucideIcon
  label: string
  value: number
  tone: string
}) {
  return (
    <div className='bg-card flex items-center gap-3 rounded-xl border px-4 py-3'>
      <div className={cn('flex size-9 items-center justify-center rounded-lg', tone)}>
        <Icon className='size-4' aria-hidden='true' />
      </div>
      <div className='min-w-0'>
        <div className='text-muted-foreground truncate text-[11px]'>{label}</div>
        <div className='text-lg font-semibold tabular-nums leading-tight'>{value}</div>
      </div>
    </div>
  )
}

/** 管理端工单处理（spec 315）：查看全部工单、回复、改状态。 */
export function TicketAdmin() {
  const { t } = useTranslation()
  const queryClient = useQueryClient()
  const currentUser = useAuthStore((state) => state.auth.user)
  const canRead = hasPermission(currentUser, 'ticket', 'read')
  const canWrite = hasPermission(currentUser, 'ticket', 'write')

  const [statusFilter, setStatusFilter] = useState<TicketStatus | ''>('')
  const [keyword, setKeyword] = useState('')
  const [selectedId, setSelectedId] = useState<number | null>(null)
  const [reply, setReply] = useState('')

  const listQuery = useQuery({
    queryKey: ['tickets', 'admin', 'list', statusFilter, keyword],
    queryFn: () =>
      adminListTickets({
        status: statusFilter || undefined,
        keyword: keyword || undefined,
        size: PAGE_SIZE,
      }),
    enabled: canRead,
    staleTime: 10_000,
  })

  const detailQuery = useQuery({
    queryKey: ['tickets', 'admin', 'detail', selectedId],
    queryFn: () => adminGetTicket(selectedId as number),
    enabled: canRead && selectedId !== null,
    staleTime: 5_000,
  })

  const invalidate = () => {
    void queryClient.invalidateQueries({ queryKey: ['tickets'] })
  }

  const replyMutation = useMutation({
    mutationFn: async () => {
      if (selectedId === null) return
      await adminReplyTicket(selectedId, reply)
    },
    onSuccess: () => {
      setReply('')
      invalidate()
    },
    onError: () => toast.error(t('Failed to send reply')),
  })

  const statusMutation = useMutation({
    mutationFn: (status: TicketStatus) => {
      if (selectedId === null) return Promise.reject(new Error('no ticket'))
      return adminUpdateTicketStatus(selectedId, status)
    },
    onSuccess: () => invalidate(),
    onError: () => toast.error(t('Failed to update ticket')),
  })

  const tickets = listQuery.data?.items ?? []
  const detail = detailQuery.data

  if (!canRead) {
    return (
      <SectionPageLayout>
        <SectionPageLayout.Title>{t('Support tickets')}</SectionPageLayout.Title>
        <SectionPageLayout.Content>
          <EmptyState
            title={t('No permission')}
            description={t('You do not have permission to view support tickets.')}
            icon={LifeBuoy}
          />
        </SectionPageLayout.Content>
      </SectionPageLayout>
    )
  }

  const stats = {
    total: tickets.length,
    open: tickets.filter((item) => item.status === 'open').length,
    processing: tickets.filter((item) => item.status === 'processing').length,
    resolved: tickets.filter((item) => item.status === 'resolved').length,
  }

  const renderList = () => {
    if (listQuery.isPending) {
      return <LoadingState className='py-6' />
    }
    if (tickets.length === 0) {
      return (
        <EmptyState
          title={t('No tickets yet')}
          description={t('Tickets created by users will show up here.')}
          icon={Inbox}
        />
      )
    }
    return (
      <ul className='flex flex-col gap-2'>
        {tickets.map((ticket: TicketSummary) => {
          const CategoryIcon = CATEGORY_ICONS[ticket.category] ?? CircleHelp
          const active = selectedId === ticket.id
          return (
            <li key={ticket.id}>
              <button
                type='button'
                onClick={() => setSelectedId(ticket.id)}
                className={cn(
                  'group w-full rounded-xl border p-3 text-left transition-all',
                  active
                    ? 'border-primary bg-primary/5 shadow-sm'
                    : 'border-border bg-card hover:border-primary/40 hover:bg-accent/50'
                )}
              >
                <div className='flex items-start gap-2.5'>
                  <div
                    className={cn(
                      'mt-0.5 flex size-8 shrink-0 items-center justify-center rounded-lg',
                      active
                        ? 'bg-primary/15 text-primary'
                        : 'bg-muted text-muted-foreground'
                    )}
                  >
                    <CategoryIcon className='size-4' strokeWidth={1.8} />
                  </div>
                  <div className='min-w-0 flex-1'>
                    <div className='flex items-start justify-between gap-2'>
                      <span className='truncate text-sm font-semibold'>
                        {ticket.subject}
                      </span>
                      <span className='text-muted-foreground shrink-0 font-mono text-[10px]'>
                        #{ticket.id}
                      </span>
                    </div>
                    <p className='text-muted-foreground mt-1 line-clamp-1 text-[11px]'>
                      {t(TICKET_CATEGORY_LABELS[ticket.category] ?? 'Other')} ·{' '}
                      {ticket.username}
                    </p>
                    <div className='mt-2 flex items-center gap-2'>
                      <TicketStatusBadge status={ticket.status} />
                      <span className='text-muted-foreground ml-auto flex items-center gap-1 text-[10px]'>
                        <Clock3 className='size-3' />
                        {dayjs(ticket.created_at * 1000).fromNow()}
                      </span>
                    </div>
                  </div>
                </div>
              </button>
            </li>
          )
        })}
      </ul>
    )
  }

  const renderDetail = () => {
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
    const CategoryIcon = CATEGORY_ICONS[detail.category] ?? CircleHelp
    return (
      <div className='flex min-h-0 flex-1 flex-col'>
        <div className='border-b pb-3'>
          <div className='flex flex-wrap items-start justify-between gap-3'>
            <div className='flex min-w-0 items-start gap-3'>
              <div className='bg-primary/10 text-primary flex size-10 shrink-0 items-center justify-center rounded-xl'>
                <CategoryIcon className='size-5' strokeWidth={1.8} />
              </div>
              <div className='min-w-0'>
                <div className='flex flex-wrap items-center gap-2'>
                  <h3 className='truncate text-base font-semibold'>
                    {detail.subject}
                  </h3>
                  <TicketStatusBadge status={detail.status} />
                </div>
                <div className='text-muted-foreground mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px]'>
                  <span className='font-mono'>#{detail.id}</span>
                  <span>{t(TICKET_CATEGORY_LABELS[detail.category] ?? 'Other')}</span>
                  <span className='flex items-center gap-1'>
                    <UserRound className='size-3' />
                    {detail.username}
                  </span>
                  <span className='flex items-center gap-1'>
                    <Timer className='size-3' />
                    {dayjs(detail.created_at * 1000).format('YYYY-MM-DD HH:mm')}
                  </span>
                </div>
              </div>
            </div>
            {canWrite ? (
              <div className='flex items-center gap-2'>
                <Button
                  type='button'
                  size='sm'
                  variant='outline'
                  onClick={() => statusMutation.mutate('processing')}
                  disabled={statusMutation.isPending || detail.status === 'processing'}
                >
                  <LoaderCircle className='size-3.5' />
                  {t('Mark in progress')}
                </Button>
                <Button
                  type='button'
                  size='sm'
                  onClick={() => statusMutation.mutate('resolved')}
                  disabled={statusMutation.isPending || detail.status === 'resolved'}
                >
                  <CheckCircle2 className='size-3.5' />
                  {t('Mark resolved')}
                </Button>
              </div>
            ) : null}
          </div>
        </div>
        <div className='flex min-h-0 flex-1 flex-col pt-3'>
          <TicketConversation
            messages={detail.messages}
            currentUserId={currentUser?.id ?? 0}
            reply={reply}
            onReplyChange={setReply}
            onSubmit={() => replyMutation.mutate()}
            submitting={replyMutation.isPending}
            closed={!canWrite || detail.status === 'closed'}
          />
        </div>
      </div>
    )
  }

  return (
    <SectionPageLayout>
      <SectionPageLayout.Title>{t('Support tickets')}</SectionPageLayout.Title>
      <SectionPageLayout.Actions>
        <div className='relative'>
          <Search className='text-muted-foreground pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2' />
          <Input
            value={keyword}
            onChange={(event) => setKeyword(event.target.value)}
            placeholder={t('Search tickets')}
            className='h-9 w-44 pl-8 sm:w-60'
            aria-label={t('Search tickets')}
          />
        </div>
      </SectionPageLayout.Actions>
      <SectionPageLayout.Content>
        <div className='flex h-full min-h-0 flex-col gap-4'>
          <div className='grid grid-cols-2 gap-2 sm:grid-cols-4'>
            <StatCard
              icon={Inbox}
              label={t('All tickets')}
              value={stats.total}
              tone='bg-primary/10 text-primary'
            />
            <StatCard
              icon={Clock3}
              label={t('Pending')}
              value={stats.open}
              tone='bg-amber-500/10 text-amber-600'
            />
            <StatCard
              icon={LoaderCircle}
              label={t('In progress')}
              value={stats.processing}
              tone='bg-blue-500/10 text-blue-600'
            />
            <StatCard
              icon={CheckCircle2}
              label={t('Resolved')}
              value={stats.resolved}
              tone='bg-emerald-500/10 text-emerald-600'
            />
          </div>

          <Tabs
            value={statusFilter}
            onValueChange={(value) => setStatusFilter(value as TicketStatus | '')}
          >
            <TabsList>
              {STATUS_FILTERS.map((status) => (
                <TabsTrigger key={status || 'all'} value={status}>
                  {status ? t(TicketStatusLabel(status)) : t('All')}
                </TabsTrigger>
              ))}
            </TabsList>
          </Tabs>

          <div className='grid min-h-0 flex-1 gap-4 lg:grid-cols-[320px_minmax(0,1fr)]'>
            <div className='bg-card min-h-0 rounded-xl border p-2'>
              {renderList()}
            </div>
            <div className='bg-card flex min-h-0 flex-col rounded-xl border p-4'>
              {renderDetail()}
            </div>
          </div>
        </div>
      </SectionPageLayout.Content>
    </SectionPageLayout>
  )
}

function TicketStatusLabel(status: TicketStatus): string {
  if (status === 'open') return 'Pending'
  if (status === 'processing') return 'In progress'
  if (status === 'resolved') return 'Resolved'
  return 'Closed'
}
