import { useTranslation } from 'react-i18next'

import { Button } from '@/components/ui/button'
import { toIntlLocale } from '@/i18n/languages'
import { formatBytes, formatNumber } from '@/lib/format'

import type { TraceStats } from '../api'

type StatsProps = {
  stats: TraceStats
  filtered?: TraceStats
  busy: boolean
  onUpdate: () => void
}

function StatsRow(props: { title: string; stats: TraceStats }) {
  const { t, i18n } = useTranslation()
  const locale = toIntlLocale(i18n.resolvedLanguage || i18n.language)
  const stats = props.stats
  const allPending = stats.pending > 0 && stats.pending === stats.conversations
  const metrics = [
    [t('Conversations'), formatNumber(stats.conversations, locale)],
    [t('Storage used'), formatBytes(stats.size, locale)],
    [t('Turns'), allPending ? '—' : formatNumber(stats.turns, locale)],
    [t('Messages'), allPending ? '—' : formatNumber(stats.messages, locale)],
    [t('Requests'), formatNumber(stats.events, locale)],
    [
      t('Tool calls'),
      allPending ? '—' : formatNumber(stats.tool_calls, locale),
    ],
  ]
  return (
    <section
      aria-label={props.title}
      className='grid gap-2 p-3 lg:grid-cols-[1fr_6fr] lg:items-center'
    >
      <div className='font-medium'>{props.title}</div>
      <dl className='grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6'>
        {metrics.map(([label, value]) => (
          <div key={label} className='min-w-0 wrap-anywhere'>
            <dt className='text-muted-foreground text-xs'>{label}</dt>
            <dd className='text-foreground text-base font-semibold tabular-nums'>
              {value}
            </dd>
          </div>
        ))}
      </dl>
      {stats.pending > 0 && (
        <p className='text-muted-foreground text-xs lg:col-span-2'>
          {t('Statistics pending: {{pending}}. Totals may be incomplete.', {
            pending: formatNumber(stats.pending, locale),
          })}
        </p>
      )}
    </section>
  )
}

export function TraceStatistics(props: StatsProps) {
  const { t } = useTranslation()
  return (
    <div className='bg-muted/30 divide-y rounded-lg border'>
      <StatsRow title={t('All conversations')} stats={props.stats} />
      {props.filtered && (
        <StatsRow title={t('Filtered results')} stats={props.filtered} />
      )}
      {(props.stats.pending > 0 || (props.filtered?.pending ?? 0) > 0) && (
        <div className='px-3 py-2'>
          <Button
            size='sm'
            variant='outline'
            disabled={props.busy}
            onClick={props.onUpdate}
          >
            {t('Update statistics')}
          </Button>
        </div>
      )}
    </div>
  )
}
