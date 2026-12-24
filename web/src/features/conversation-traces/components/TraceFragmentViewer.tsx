import { useId, useState } from 'react'
import { useTranslation } from 'react-i18next'

import { CopyButton } from '@/components/copy-button'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { toIntlLocale } from '@/i18n/languages'
import { formatNumber } from '@/lib/format'

type TraceFragmentViewerProps = {
  fragments: string[]
  requests: Map<number, number>
  complete: boolean
}

export function TraceFragmentViewer(props: TraceFragmentViewerProps) {
  const { t, i18n } = useTranslation()
  const locale = toIntlLocale(i18n.resolvedLanguage || i18n.language)
  const fragmentInputID = useId()
  const requestInputID = useId()
  const [fragment, setFragment] = useState(0)
  const [fragmentTarget, setFragmentTarget] = useState('')
  const [requestTarget, setRequestTarget] = useState('')
  const fragmentCount = Math.max(1, props.fragments.length)
  const target = Number(fragmentTarget)
  const validFragment =
    /^[0-9]+$/.test(fragmentTarget) && target >= 1 && target <= fragmentCount
  const requestFragment = props.requests.get(Number(requestTarget))
  const validRequest =
    /^[0-9]+$/.test(requestTarget) && requestFragment !== undefined
  const content = props.fragments[fragment] ?? ''
  let emptyText = t('Waiting for conversation data...')
  if (props.complete) emptyText = t('No conversation content')

  return (
    <section className='flex h-full min-h-0 min-w-0 flex-col gap-3'>
      <div className='flex flex-wrap items-center justify-between gap-2'>
        <p className='text-muted-foreground text-sm' role='status'>
          {props.complete
            ? t('Conversation loaded')
            : t('Receiving conversation...')}
        </p>
        {content && (
          <CopyButton
            key={fragment}
            value={content}
            aria-label={t('Copy current fragment')}
          />
        )}
      </div>
      <div className='flex flex-wrap items-center gap-2'>
        <Button
          variant='outline'
          size='sm'
          disabled={fragment <= 0}
          onClick={() => setFragment((value) => Math.max(0, value - 1))}
        >
          {t('Previous fragment')}
        </Button>
        <span className='text-muted-foreground text-sm' aria-live='polite'>
          {t('Fragment {{current}} of {{total}}', {
            current: formatNumber(fragment + 1, locale),
            total: formatNumber(fragmentCount, locale),
          })}
        </span>
        <Button
          variant='outline'
          size='sm'
          disabled={fragment >= fragmentCount - 1}
          onClick={() =>
            setFragment((value) => Math.min(fragmentCount - 1, value + 1))
          }
        >
          {t('Next fragment')}
        </Button>
      </div>
      <div className='flex flex-wrap gap-x-6 gap-y-3'>
        <form
          className='flex flex-wrap items-center gap-2'
          onSubmit={(event) => {
            event.preventDefault()
            if (validFragment) setFragment(target - 1)
          }}
        >
          <Label htmlFor={fragmentInputID}>{t('Go to fragment')}</Label>
          <Input
            id={fragmentInputID}
            className='w-24'
            inputMode='numeric'
            value={fragmentTarget}
            onChange={(event) => setFragmentTarget(event.target.value)}
            aria-invalid={fragmentTarget !== '' && !validFragment}
          />
          <Button
            type='submit'
            size='sm'
            variant='outline'
            disabled={!validFragment}
            aria-label={t('Go to fragment')}
          >
            {t('Go')}
          </Button>
        </form>
        <form
          className='flex flex-wrap items-center gap-2'
          onSubmit={(event) => {
            event.preventDefault()
            if (validRequest && requestFragment !== undefined) {
              setFragment(Math.min(requestFragment, fragmentCount - 1))
            }
          }}
        >
          <Label htmlFor={requestInputID}>{t('Go to request')}</Label>
          <Input
            id={requestInputID}
            className='w-24'
            inputMode='numeric'
            value={requestTarget}
            onChange={(event) => setRequestTarget(event.target.value)}
            aria-invalid={requestTarget !== '' && !validRequest}
          />
          <Button
            type='submit'
            size='sm'
            variant='outline'
            disabled={!validRequest}
            aria-label={t('Go to request')}
          >
            {t('Go')}
          </Button>
        </form>
      </div>
      <pre
        key={fragment}
        tabIndex={0}
        role='region'
        className='bg-muted/40 min-h-24 min-w-0 flex-1 overflow-auto rounded-lg border p-4 font-mono text-xs leading-5 [overflow-wrap:anywhere] whitespace-pre-wrap'
        aria-label={t('Conversation JSON fragment')}
      >
        {content || emptyText}
      </pre>
      {props.fragments.length > 1 && (
        <p className='text-muted-foreground shrink-0 text-xs'>
          {t(
            'Large conversations are shown in fragments to keep the page responsive.'
          )}
        </p>
      )}
    </section>
  )
}
