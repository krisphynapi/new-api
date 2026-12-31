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
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Loader2, MessageSquare, Send } from 'lucide-react'
import { type ReactNode, useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { Textarea } from '@/components/ui/textarea'
import { cn } from '@/lib/utils'

import {
  getResourceMatchThread,
  postResourceMatchMessage,
  type ResourceMatchAuthorRole,
  type ResourceMatchMessage,
  type ResourceMatchRole,
} from '../api'

const ROLE_LABEL: Record<ResourceMatchRole, string> = {
  upstream: 'I am an upstream provider',
  downstream: 'I am a downstream buyer',
  passerby: 'Just a passerby',
}

function formatTime(ts: number): string {
  if (!ts) return '-'
  try {
    return new Date(ts * 1000).toLocaleString()
  } catch {
    return '-'
  }
}

function extractErrorMessage(error: unknown, fallback: string): string {
  const err = error as { response?: { data?: { message?: string } } }
  return err?.response?.data?.message || fallback
}

function roleLabel(role: ResourceMatchAuthorRole, t: (key: string) => string) {
  return role === 'admin' ? t('Administrator') : t('Submitter')
}

/** 列表卡片上的「会话」入口：带消息数与该角色未读红点。 */
export function ResourceMatchThreadButton(props: {
  unread: number
  count: number
  onClick: () => void
}) {
  const { t } = useTranslation()
  return (
    <Button
      size='sm'
      variant='outline'
      onClick={props.onClick}
      className='gap-1.5 active:scale-[0.98]'
      aria-label={t('Open conversation')}
    >
      <MessageSquare className='size-3.5' />
      {t('Conversation')}
      {props.count > 0 ? (
        <span className='text-muted-foreground text-xs'>({props.count})</span>
      ) : null}
      {props.unread > 0 ? (
        <Badge className='h-4 min-w-4 px-1 text-[10px] tabular-nums'>
          {props.unread > 99 ? '99+' : props.unread}
        </Badge>
      ) : null}
    </Button>
  )
}

function MessageBubble(props: {
  authorName: string
  authorRole: ResourceMatchAuthorRole
  content: string
  createdAt: number
  own: boolean
}) {
  const { t } = useTranslation()
  return (
    <div
      className={cn(
        'max-w-[88%] rounded-lg border px-3 py-2 text-xs',
        props.own
          ? 'border-primary/30 bg-primary/10 self-end'
          : 'bg-muted/40 self-start'
      )}
    >
      <div className='text-muted-foreground mb-1 flex flex-wrap items-center gap-2 text-[10px]'>
        <span className='text-foreground font-medium'>
          {props.authorName || roleLabel(props.authorRole, t)}
        </span>
        <span>{roleLabel(props.authorRole, t)}</span>
        <span>{formatTime(props.createdAt)}</span>
      </div>
      <div className='break-words whitespace-pre-wrap'>{props.content}</div>
    </div>
  )
}

/**
 * 资源对接会话弹窗：提交者与管理员围绕一条对接记录留言。
 * 打开即清零当前查看者一侧的未读数；每 8 秒轮询一次新消息。
 */
export function ResourceMatchThreadDialog(props: {
  matchId: number | null
  viewer: ResourceMatchAuthorRole
  onClose: () => void
  onChanged?: () => void
}) {
  const { t } = useTranslation()
  const queryClient = useQueryClient()
  const [reply, setReply] = useState('')
  const [sending, setSending] = useState(false)
  const open = (props.matchId ?? 0) > 0
  const query = useQuery({
    queryKey: ['resource-match', 'thread', props.matchId],
    queryFn: () => getResourceMatchThread(props.matchId ?? 0),
    enabled: open,
    staleTime: 0,
    refetchInterval: open ? 8000 : false,
  })
  const detail = query.data
  const messages: ResourceMatchMessage[] = detail?.messages ?? []

  // 打开（或收到新消息）时后端已把当前查看者的未读清零，这里同步侧边栏红点。
  useEffect(() => {
    if (open && query.dataUpdatedAt > 0) {
      void queryClient.invalidateQueries({
        queryKey: ['resource-match', 'unread'],
      })
    }
  }, [open, query.dataUpdatedAt, queryClient])

  const send = async () => {
    const content = reply.trim()
    if (!content || !props.matchId) {
      toast.error(t('Message content is required'))
      return
    }
    setSending(true)
    try {
      const res = await postResourceMatchMessage(props.matchId, content)
      if (res?.success === false) {
        toast.error(res.message || t('Operation failed'))
        return
      }
      setReply('')
      await query.refetch()
      await queryClient.invalidateQueries({ queryKey: ['resource-match'] })
      props.onChanged?.()
    } catch (error: unknown) {
      toast.error(extractErrorMessage(error, t('Operation failed')))
    } finally {
      setSending(false)
    }
  }

  const renderBody = (): ReactNode => {
    if (query.isLoading) {
      return (
        <div className='text-muted-foreground flex flex-1 items-center justify-center text-xs'>
          {t('Loading...')}
        </div>
      )
    }
    const match = detail?.match
    if (!match) {
      return (
        <div className='text-muted-foreground flex flex-1 items-center justify-center text-xs'>
          {t('Operation failed')}
        </div>
      )
    }
    return (
      <>
        <div className='flex min-h-0 flex-1 flex-col gap-2 overflow-y-auto px-3 py-3'>
          <div className='bg-muted/30 self-start rounded-lg border border-dashed px-3 py-2 text-xs'>
            <div className='text-muted-foreground mb-1 flex flex-wrap items-center gap-2 text-[10px]'>
              <span className='text-foreground font-medium'>
                {t('Initial submission')}
              </span>
              <span>{formatTime(match.created_at)}</span>
            </div>
            {match.resource_url ? (
              <div className='text-primary mb-1 text-[11px] break-all'>
                {match.resource_url}
              </div>
            ) : null}
            <div className='break-words whitespace-pre-wrap'>
              {match.content}
            </div>
          </div>

          {messages.length === 0 ? (
            <div className='text-muted-foreground py-6 text-center text-xs'>
              {t('No messages yet')}
            </div>
          ) : (
            messages.map((message) => (
              <MessageBubble
                key={message.id}
                authorName={message.author_name}
                authorRole={message.author_role}
                content={message.content}
                createdAt={message.created_at}
                own={message.author_role === props.viewer}
              />
            ))
          )}
        </div>

        <div className='flex flex-col gap-2 border-t px-3 py-3'>
          <Textarea
            value={reply}
            onChange={(event) => setReply(event.target.value)}
            className='min-h-[72px] text-xs'
            maxLength={2000}
            placeholder={t('Reply to this match conversation')}
          />
          <div className='flex items-center justify-between gap-2'>
            <span className='text-muted-foreground text-[10px]'>
              {reply.length}/2000
            </span>
            <Button
              size='sm'
              className='gap-1.5'
              disabled={sending}
              onClick={() => void send()}
            >
              {sending ? (
                <Loader2 className='size-3.5 animate-spin' />
              ) : (
                <Send className='size-3.5' />
              )}
              {t('Send message')}
            </Button>
          </div>
        </div>
      </>
    )
  }

  const match = detail?.match

  return (
    <Dialog open={open} onOpenChange={(value) => !value && props.onClose()}>
      <DialogContent className='flex h-[85svh] max-h-[85svh] w-[calc(100vw-1rem)] max-w-2xl flex-col gap-0 overflow-hidden p-0'>
        <DialogHeader className='border-b px-4 pt-4 pb-3'>
          <DialogTitle className='flex items-center gap-2 text-base'>
            <MessageSquare className='size-4' />
            {t('Match conversation')}
          </DialogTitle>
          <DialogDescription className='text-xs'>
            {match
              ? `${t(ROLE_LABEL[match.role] ?? ROLE_LABEL.upstream)} · ${match.region} · #${match.id}`
              : t('Loading...')}
          </DialogDescription>
        </DialogHeader>

        {renderBody()}
      </DialogContent>
    </Dialog>
  )
}
