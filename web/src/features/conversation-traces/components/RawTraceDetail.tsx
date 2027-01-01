import { useQuery } from '@tanstack/react-query'
import { Download } from 'lucide-react'
import { useEffect, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'

import { Dialog } from '@/components/dialog'
import { ErrorState } from '@/components/error-state'
import { LoadingState } from '@/components/loading-state'
import { Button } from '@/components/ui/button'
import { getServerErrorMessage } from '@/lib/server-error-message'

import { getRawTrace } from '../api'

type RawTraceDetailProps = {
  id: string
  onClose: () => void
  onDownload: (id: string) => void
  downloadPending: boolean
}

export function RawTraceDetail(props: RawTraceDetailProps) {
  const { t } = useTranslation()
  const [open, setOpen] = useState(true)
  const query = useQuery({
    queryKey: ['raw-trace', props.id],
    queryFn: () => getRawTrace(props.id),
    retry: false,
    meta: { errorToast: false },
  })
  useEffect(() => {
    setOpen(true)
  }, [props.id])

  const rawJson = useMemo(
    () => (query.data ? JSON.stringify(query.data, null, 2) : ''),
    [query.data]
  )

  let content = <LoadingState message={t('Loading raw gateway log...')} />
  if (query.isError) {
    content = (
      <ErrorState
        description={getServerErrorMessage(
          query.error,
          t('Failed to load raw gateway log')
        )}
        onRetry={() => void query.refetch()}
      />
    )
  } else if (query.data) {
    const text = rawJson
    content = (
      <pre
        tabIndex={0}
        role='region'
        aria-label={t('Raw gateway log JSON')}
        className='bg-muted/40 max-h-[60dvh] overflow-auto rounded-lg border p-4 font-mono text-xs leading-5 [overflow-wrap:anywhere] whitespace-pre-wrap'
      >
        {text}
      </pre>
    )
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(value) => {
        if (value) return
        setOpen(false)
        props.onClose()
      }}
      title={t('Raw gateway log')}
      description={t(
        'Complete upstream request, response, stream events and call metadata.'
      )}
      contentHeight='100%'
      contentClassName='h-[min(94dvh,960px)] overflow-hidden sm:max-w-[min(96vw,1440px)]'
      bodyClassName='h-full min-h-0'
      footer={
        <div className='flex w-full justify-end'>
          <Button
            variant='outline'
            disabled={query.isPending || props.downloadPending}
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
