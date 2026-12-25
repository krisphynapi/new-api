import {
  AlertTriangleIcon,
  BrainIcon,
  FileTextIcon,
  ImageIcon,
  MessageSquareIcon,
  UserRoundIcon,
  WrenchIcon,
} from 'lucide-react'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'

import {
  CodeBlock,
  CodeBlockCopyButton,
} from '@/components/ai-elements/code-block'
import { Message, MessageContent } from '@/components/ai-elements/message'
import { Response } from '@/components/ai-elements/response'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { toIntlLocale } from '@/i18n/languages'
import { formatNumber } from '@/lib/format'
import { cn } from '@/lib/utils'

import type { TranscriptEntry } from './transcript'

const pageSize = 40
const textLimit = 2000

function looksLikeJSON(value: string): boolean {
  const trimmed = value.trim()
  return (
    (trimmed.startsWith('{') && trimmed.endsWith('}')) ||
    (trimmed.startsWith('[') && trimmed.endsWith(']'))
  )
}

function ExpandableText(props: { text: string; limit?: number }) {
  const { t } = useTranslation()
  const [expanded, setExpanded] = useState(false)
  const limit = props.limit ?? textLimit
  const clipped = props.text.length > limit
  const content =
    clipped && !expanded ? `${props.text.slice(0, limit)}…` : props.text
  return (
    <div className='min-w-0 space-y-2'>
      <div className='max-h-[55dvh] overflow-auto leading-relaxed [overflow-wrap:anywhere] whitespace-pre-wrap'>
        {content}
      </div>
      {clipped && (
        <Button
          variant='ghost'
          size='sm'
          className='self-start'
          aria-expanded={expanded}
          onClick={() => setExpanded(!expanded)}
        >
          {expanded ? t('Collapse') : t('Expand')}
        </Button>
      )}
    </div>
  )
}

function StructuredContent(props: {
  text: string
  language?: string
  title?: string
  copyLabel?: string
}) {
  const { t } = useTranslation()
  const [expanded, setExpanded] = useState(false)
  const value = props.text.trim()
  const isJSON = looksLikeJSON(value)
  if (!isJSON) return <ExpandableText text={props.text} />
  const formatted = (() => {
    try {
      return JSON.stringify(JSON.parse(value), null, 2)
    } catch {
      return value
    }
  })()
  const lineCount = formatted.split('\n').length
  const clipped = lineCount > 16
  const code =
    clipped && !expanded
      ? formatted.split('\n').slice(0, 12).join('\n')
      : formatted
  return (
    <div className='min-w-0 space-y-2'>
      <CodeBlock
        code={code}
        language={props.language ?? 'json'}
        title={props.title ?? t('JSON')}
        collapsedLines={12}
        enableCollapse={false}
        showToolbar
        showLineNumbers
      >
        <CodeBlockCopyButton aria-label={props.copyLabel ?? t('Copy code')} />
      </CodeBlock>
      {clipped && (
        <Button
          variant='ghost'
          size='sm'
          aria-expanded={expanded}
          onClick={() => setExpanded(!expanded)}
        >
          {expanded ? t('Collapse') : t('Expand')}
        </Button>
      )}
    </div>
  )
}

function RoleIcon({ role }: { role: TranscriptEntry['role'] }) {
  const className = 'size-3.5'
  switch (role) {
    case 'user':
      return <UserRoundIcon className={className} aria-hidden='true' />
    case 'call':
      return <WrenchIcon className={className} aria-hidden='true' />
    case 'reasoning':
      return <BrainIcon className={className} aria-hidden='true' />
    case 'media':
      return <ImageIcon className={className} aria-hidden='true' />
    case 'error':
      return <AlertTriangleIcon className={className} aria-hidden='true' />
    case 'system':
    case 'developer':
    case 'compaction':
      return <FileTextIcon className={className} aria-hidden='true' />
    default:
      return <MessageSquareIcon className={className} aria-hidden='true' />
  }
}

function Entry({ entry }: { entry: TranscriptEntry }) {
  const { t } = useTranslation()
  const labels: Record<TranscriptEntry['role'], string> = {
    system: t('System prompt'),
    developer: t('Developer prompt'),
    user: t('User'),
    assistant: t('Assistant'),
    call: t('Tool call'),
    result: t('Tool result'),
    reasoning: t('Reasoning'),
    compaction: t('Context compaction'),
    error: t('Error'),
    media: t('Media'),
    other: t('Other content'),
  }
  const user = entry.role === 'user'
  const conversationMessage = user || entry.role === 'assistant'
  const header = (
    <div className='flex min-w-0 flex-wrap items-center gap-2 text-xs'>
      <Badge variant='secondary' className='gap-1.5 font-medium'>
        <RoleIcon role={entry.role} />
        {labels[entry.role]}
      </Badge>
      {entry.name && (
        <code className='bg-background/70 max-w-full truncate rounded px-1.5 py-0.5 font-mono text-[11px]'>
          {entry.name}
        </code>
      )}
      {entry.id && (
        <code className='text-muted-foreground max-w-full truncate font-mono text-[11px]'>
          {entry.id}
        </code>
      )}
      {entry.mime && <Badge variant='outline'>{entry.mime}</Badge>}
    </div>
  )

  if (conversationMessage) {
    return (
      <Message from={user ? 'user' : 'assistant'} className='items-start'>
        <MessageContent
          variant={user ? 'contained' : 'flat'}
          className={cn(
            'max-w-[96%] gap-2 rounded-xl px-4 py-3',
            user
              ? 'bg-primary text-primary-foreground'
              : 'bg-muted/35 w-full border'
          )}
        >
          {header}
          {entry.text && <Response final>{entry.text}</Response>}
        </MessageContent>
      </Message>
    )
  }

  if (entry.role === 'call') {
    return (
      <article className='bg-muted/25 rounded-xl border p-3 sm:p-4'>
        {header}
        <div className='mt-3'>
          <p className='text-muted-foreground mb-1.5 text-[11px] font-semibold tracking-wide uppercase'>
            {t('Arguments')}
          </p>
          {entry.text ? (
            <StructuredContent
              text={entry.text}
              title={t('Tool arguments')}
              copyLabel={t('Copy arguments')}
            />
          ) : (
            <p className='text-muted-foreground text-sm'>{t('No arguments')}</p>
          )}
        </div>
      </article>
    )
  }

  if (entry.role === 'result') {
    return (
      <article className='border-l-primary/60 bg-muted/20 rounded-xl border-l-2 p-3 sm:p-4'>
        {header}
        <div className='mt-3'>
          <p className='text-muted-foreground mb-1.5 text-[11px] font-semibold tracking-wide uppercase'>
            {t('Output')}
          </p>
          {entry.text ? (
            <StructuredContent
              text={entry.text}
              title={t('Tool output')}
              copyLabel={t('Copy output')}
            />
          ) : (
            <p className='text-muted-foreground text-sm'>{t('No output')}</p>
          )}
        </div>
      </article>
    )
  }

  if (entry.role === 'reasoning') {
    return (
      <article className='border-muted-foreground/30 bg-background/60 rounded-xl border border-dashed p-3 sm:p-4'>
        {header}
        {entry.text && (
          <div className='mt-2'>
            <ExpandableText text={entry.text} limit={600} />
          </div>
        )}
      </article>
    )
  }

  if (entry.role === 'media') {
    return (
      <article className='bg-muted/20 rounded-xl border p-3 sm:p-4'>
        {header}
        <div className='mt-2 font-mono text-xs break-all'>{entry.text}</div>
      </article>
    )
  }

  if (entry.role === 'error') {
    return (
      <article className='border-destructive/40 bg-destructive/5 text-destructive rounded-xl border p-3 sm:p-4'>
        {header}
        <div className='mt-2'>
          <ExpandableText text={entry.text} limit={600} />
        </div>
      </article>
    )
  }

  return (
    <article className='bg-muted/20 rounded-xl border p-3 sm:p-4'>
      {header}
      {entry.text && (
        <div className='mt-2'>
          {entry.role === 'compaction' ? (
            <ExpandableText text={entry.text} limit={1200} />
          ) : (
            <StructuredContent text={entry.text} title={t('Content')} />
          )}
        </div>
      )}
    </article>
  )
}

export function TraceConversation(props: {
  entries: TranscriptEntry[]
  complete: boolean
  invalid: boolean
}) {
  const { t, i18n } = useTranslation()
  const locale = toIntlLocale(i18n.resolvedLanguage || i18n.language)
  const [page, setPage] = useState(0)
  const pages = Math.ceil(props.entries.length / pageSize)
  const offset = page * pageSize
  const counts = props.entries.reduce(
    (result, entry) => {
      result[entry.role] = (result[entry.role] ?? 0) + 1
      return result
    },
    {} as Partial<Record<TranscriptEntry['role'], number>>
  )
  const summary = [
    counts.system && t('{{count}} system', { count: counts.system }),
    counts.user && t('{{count}} user', { count: counts.user }),
    counts.assistant && t('{{count}} assistant', { count: counts.assistant }),
    counts.call && t('{{count}} tool calls', { count: counts.call }),
    counts.result && t('{{count}} tool results', { count: counts.result }),
  ].filter(Boolean)
  return (
    <div className='flex h-full min-h-0 flex-col gap-2'>
      <div
        className='text-muted-foreground flex flex-wrap items-center justify-between gap-2 text-xs'
        role='status'
      >
        <div className='flex flex-wrap items-center gap-2'>
          <span>
            {props.complete
              ? t('Conversation loaded')
              : t('Receiving conversation...')}
          </span>
          {summary.length > 0 && (
            <span className='text-muted-foreground/80'>
              · {summary.join(' · ')}
            </span>
          )}
        </div>
        {pages > 1 && (
          <div className='flex items-center gap-2'>
            <Button
              size='sm'
              variant='outline'
              disabled={page === 0}
              onClick={() => setPage(page - 1)}
            >
              {t('Previous')}
            </Button>
            <span>
              {formatNumber(page + 1, locale)} / {formatNumber(pages, locale)}
            </span>
            <Button
              size='sm'
              variant='outline'
              disabled={page + 1 >= pages}
              onClick={() => setPage(page + 1)}
            >
              {t('Next')}
            </Button>
          </div>
        )}
      </div>
      {props.invalid && (
        <p role='alert' className='text-destructive text-sm'>
          {t('Some messages could not be displayed. Check the JSON tab.')}
        </p>
      )}
      <div
        key={page}
        role='region'
        aria-label={t('Conversation history')}
        tabIndex={0}
        className='bg-muted/10 min-h-0 flex-1 space-y-3 overflow-y-auto overscroll-contain rounded-xl border p-3 sm:p-5'
      >
        {props.entries.slice(offset, offset + pageSize).map((entry) => (
          <Entry key={entry.key} entry={entry} />
        ))}
        {!props.entries.length && (
          <p className='text-muted-foreground py-12 text-center'>
            {props.complete
              ? t('No conversation content')
              : t('Waiting for conversation data...')}
          </p>
        )}
      </div>
    </div>
  )
}
