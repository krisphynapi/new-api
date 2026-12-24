import { Download } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'

import { Dialog } from '@/components/dialog'
import { ErrorState } from '@/components/error-state'
import { LoadingState } from '@/components/loading-state'
import { Button } from '@/components/ui/button'
import { toIntlLocale } from '@/i18n/languages'
import { formatNumber } from '@/lib/format'
import { getServerErrorMessage } from '@/lib/server-error-message'

import {
  streamConversationTrace,
  TraceTextFragments,
  type TraceStreamStart,
} from './streaming'
import { TraceFragmentViewer } from './TraceFragmentViewer'

type TraceDetailProps = {
  id: string
  onClose: () => void
  onDownload: (id: string) => void
  downloadPending: boolean
}

type StreamSnapshot = {
  start: TraceStreamStart | null
  fragments: string[]
  requests: Map<number, number>
  characters: number
  complete: boolean
  error: unknown
}

export function TraceDetail(props: TraceDetailProps) {
  const [attempt, setAttempt] = useState(0)
  return (
    <TraceDetailSession
      key={`${props.id}/${attempt}`}
      {...props}
      onRetry={() => setAttempt((value) => value + 1)}
    />
  )
}

function TraceDetailSession(props: TraceDetailProps & { onRetry: () => void }) {
  const { t, i18n } = useTranslation()
  const locale = toIntlLocale(i18n.resolvedLanguage || i18n.language)
  const [open, setOpen] = useState(true)
  const [snapshot, setSnapshot] = useState<StreamSnapshot>(() => ({
    start: null,
    fragments: [],
    requests: new Map(),
    characters: 0,
    complete: false,
    error: null,
  }))
  const controllerRef = useRef<AbortController | null>(null)

  useEffect(() => {
    const controller = new AbortController()
    controllerRef.current = controller
    const document = new TraceTextFragments()
    let start: TraceStreamStart | null = null
    let timer: number | undefined
    const publish = (complete = false, error: unknown = null): void => {
      window.clearTimeout(timer)
      timer = undefined
      if (controller.signal.aborted) return
      setSnapshot({
        start,
        fragments: [...document.fragments],
        requests: new Map(document.requests),
        characters: document.characters,
        complete,
        error,
      })
    }
    void streamConversationTrace(props.id, {
      signal: controller.signal,
      onStart: (value) => {
        start = value
        publish()
      },
      onChunk: (chunk) => {
        document.append(chunk.text, chunk.index)
        // Bound React updates independently of network chunk frequency.
        timer ??= window.setTimeout(() => publish(), 50)
      },
    }).then(
      () => publish(true),
      (error: unknown) => publish(false, error)
    )
    return () => {
      controller.abort()
      window.clearTimeout(timer)
    }
  }, [props.id])

  let content = <LoadingState message={t('Loading conversation stream...')} />
  if (snapshot.error) {
    content = (
      <ErrorState
        description={getServerErrorMessage(
          snapshot.error,
          t('Failed to load conversation trace')
        )}
        onRetry={props.onRetry}
      />
    )
  } else if (snapshot.start) {
    content = (
      <TraceFragmentViewer
        fragments={snapshot.fragments}
        requests={snapshot.requests}
        complete={snapshot.complete}
      />
    )
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(value) => {
        if (value) return
        controllerRef.current?.abort()
        setOpen(false)
        props.onClose()
      }}
      title={t('Conversation JSON')}
      description={t(
        'Conversation content only. It may still contain sensitive information.'
      )}
      contentHeight='100%'
      contentClassName='h-[min(94dvh,960px)] overflow-hidden sm:max-w-[min(96vw,1440px)]'
      bodyClassName='h-full min-h-0'
      footer={
        <div className='flex w-full flex-wrap items-center justify-between gap-3'>
          <div className='text-muted-foreground min-w-0 space-y-1 text-xs'>
            {snapshot.start && (
              <>
                <p className='break-all'>{snapshot.start.protocol}</p>
                <p>
                  {t('Requests received {{loaded}} of {{total}}', {
                    loaded: formatNumber(snapshot.requests.size, locale),
                    total: formatNumber(snapshot.start.total, locale),
                  })}
                </p>
                <p>
                  {t('Loaded characters {{count}}', {
                    count: formatNumber(snapshot.characters, locale),
                  })}
                </p>
              </>
            )}
          </div>
          <Button
            variant='outline'
            disabled={
              !snapshot.complete ||
              Boolean(snapshot.error) ||
              props.downloadPending
            }
            onClick={() => props.onDownload(props.id)}
          >
            <Download aria-hidden='true' />
            {t('Download JSON')}
          </Button>
        </div>
      }
    >
      {content}
    </Dialog>
  )
}
