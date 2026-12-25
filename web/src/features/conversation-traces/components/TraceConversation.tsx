import { useState } from 'react'
import { useTranslation } from 'react-i18next'

import { Message, MessageContent } from '@/components/ai-elements/message'
import { Button } from '@/components/ui/button'
import { toIntlLocale } from '@/i18n/languages'
import { formatNumber } from '@/lib/format'

import type { TranscriptEntry } from './transcript'

const pageSize = 40
const excerptSize = 2000

function Entry({ entry }: { entry: TranscriptEntry }) {
  const { t } = useTranslation()
  const [expanded, setExpanded] = useState(false)
  const labels = {
    system: t('System prompt'),
    developer: t('Developer prompt'),
    user: t('User'),
    assistant: t('Assistant'),
    call: t('Tool call'),
    result: t('Tool result'),
    reasoning: t('Reasoning'),
    compaction: t('Context compaction'),
    other: t('Other content'),
  }
  const user = entry.role === 'user'
  const auxiliary = !user && entry.role !== 'assistant'
  const limit = auxiliary ? 360 : excerptSize
  const clipped = entry.text.length > limit
  const content =
    clipped && !expanded ? `${entry.text.slice(0, limit)}…` : entry.text
  return (
    <Message from={user ? 'user' : 'assistant'}>
      <MessageContent
        variant='flat'
        className={
          auxiliary ? 'bg-muted/50 w-full border px-4 py-3' : 'max-w-[94%] py-2'
        }
      >
        <div className='text-muted-foreground flex flex-wrap items-center gap-x-2 text-xs [overflow-wrap:anywhere]'>
          <span className='text-foreground font-semibold'>
            {labels[entry.role]}
          </span>
          {entry.name && <code>{entry.name}</code>}
          {entry.id && <code>{entry.id}</code>}
        </div>
        {content && (
          <div className='max-h-[50dvh] overflow-auto leading-relaxed [overflow-wrap:anywhere] whitespace-pre-wrap'>
            {content}
          </div>
        )}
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
      </MessageContent>
    </Message>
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
  return (
    <div className='flex h-full min-h-0 flex-col gap-2'>
      <div
        className='text-muted-foreground flex flex-wrap items-center justify-between gap-2 text-xs'
        role='status'
      >
        <span>
          {props.complete
            ? t('Conversation loaded')
            : t('Receiving conversation...')}
        </span>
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
        <p role='alert'>
          {t('Some messages could not be displayed. Check the JSON tab.')}
        </p>
      )}
      <div
        key={page}
        role='region'
        aria-label={t('Conversation history')}
        tabIndex={0}
        className='min-h-0 flex-1 space-y-4 overflow-y-auto overscroll-contain rounded-lg border p-3 sm:p-5'
      >
        {props.entries.slice(offset, offset + pageSize).map((entry) => (
          <Entry key={entry.key} entry={entry} />
        ))}
        {!props.entries.length && (
          <p className='text-muted-foreground text-center'>
            {props.complete
              ? t('No conversation content')
              : t('Waiting for conversation data...')}
          </p>
        )}
      </div>
    </div>
  )
}
