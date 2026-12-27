import { useTranslation } from 'react-i18next'

import {
  Table,
  TableBody,
  TableCaption,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table'
import { toIntlLocale } from '@/i18n/languages'
import { formatBytes, formatNumber } from '@/lib/format'

import type { RawTraceStats } from '../api'
import { StatisticsPanel, type StatisticsSection } from './StatisticsPanel'

function ModelStatsTable(props: {
  title: string
  models: NonNullable<RawTraceStats['by_model']>
}) {
  const { t, i18n } = useTranslation()
  const locale = toIntlLocale(i18n.resolvedLanguage || i18n.language)
  return (
    <section aria-label={props.title} className='rounded-lg border'>
      <div className='border-b px-3 py-2'>
        <h3 className='font-medium'>{props.title}</h3>
      </div>
      <Table>
        <TableCaption className='sr-only'>{props.title}</TableCaption>
        <TableHeader>
          <TableRow>
            <TableHead>{t('Model')}</TableHead>
            <TableHead>{t('Calls')}</TableHead>
            <TableHead>{t('Storage used')}</TableHead>
            <TableHead>{t('Uploaded size')}</TableHead>
            <TableHead>{t('Unexported size')}</TableHead>
            <TableHead>{t('Input tokens')}</TableHead>
            <TableHead>{t('Output tokens')}</TableHead>
            <TableHead>{t('Total tokens')}</TableHead>
            <TableHead>{t('Success')}</TableHead>
            <TableHead>{t('Failed')}</TableHead>
            <TableHead>{t('Streaming')}</TableHead>
            <TableHead>{t('Truncated')}</TableHead>
            <TableHead>{t('Average duration')}</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {props.models.map((model) => {
            const averageDuration =
              model.calls > 0 ? Math.round(model.duration_ms / model.calls) : 0
            return (
              <TableRow key={model.model}>
                <TableCell>
                  <span
                    className='block max-w-[240px] truncate font-mono text-xs'
                    title={model.model}
                  >
                    {model.model || '—'}
                  </span>
                </TableCell>
                <TableCell>{formatNumber(model.calls, locale)}</TableCell>
                <TableCell>{formatBytes(model.size, locale)}</TableCell>
                <TableCell>
                  {formatBytes(model.uploaded_size ?? 0, locale)}
                </TableCell>
                <TableCell>
                  {formatBytes(model.unexported_size ?? 0, locale)}
                </TableCell>
                <TableCell>
                  {formatNumber(model.input_tokens, locale)}
                </TableCell>
                <TableCell>
                  {formatNumber(model.output_tokens, locale)}
                </TableCell>
                <TableCell>
                  {formatNumber(model.total_tokens, locale)}
                </TableCell>
                <TableCell>{formatNumber(model.success, locale)}</TableCell>
                <TableCell>{formatNumber(model.failed, locale)}</TableCell>
                <TableCell>{formatNumber(model.streaming, locale)}</TableCell>
                <TableCell>{formatNumber(model.truncated, locale)}</TableCell>
                <TableCell>
                  {`${formatNumber(averageDuration, locale)} ms`}
                </TableCell>
              </TableRow>
            )
          })}
        </TableBody>
      </Table>
    </section>
  )
}

export function RawTraceStatistics(props: {
  stats: RawTraceStats
  filtered?: RawTraceStats
}) {
  const { t, i18n } = useTranslation()
  const locale = toIntlLocale(i18n.resolvedLanguage || i18n.language)
  const section = (title: string, stats: RawTraceStats): StatisticsSection => {
    const missingUsage = Math.max(stats.calls - stats.usage_calls, 0)
    const averageDuration =
      stats.calls > 0 ? Math.round(stats.duration_ms / stats.calls) : 0
    return {
      title,
      metrics: [
        {
          label: t('Calls'),
          value: formatNumber(stats.calls, locale),
        },
        {
          label: t('Storage used'),
          value: formatBytes(stats.size, locale),
        },
        {
          label: t('Success'),
          value: formatNumber(stats.success, locale),
        },
        {
          label: t('Failed'),
          value: formatNumber(stats.failed, locale),
        },
        {
          label: t('Streaming'),
          value: formatNumber(stats.streaming, locale),
        },
        {
          label: t('Truncated'),
          value: formatNumber(stats.truncated, locale),
        },
        {
          label: t('Input tokens'),
          value: formatNumber(stats.input_tokens, locale),
        },
        {
          label: t('Output tokens'),
          value: formatNumber(stats.output_tokens, locale),
        },
        {
          label: t('Total tokens'),
          value: formatNumber(stats.total_tokens, locale),
        },
        {
          label: t('Average duration'),
          value: `${formatNumber(averageDuration, locale)} ms`,
        },
      ],
      note:
        missingUsage > 0
          ? t(
              'Calls without recorded token usage: {{count}}. Token totals may be incomplete.',
              { count: formatNumber(missingUsage, locale) }
            )
          : undefined,
    }
  }
  const sections = [section(t('All raw logs'), props.stats)]
  if (props.filtered) {
    sections.push(section(t('Filtered results'), props.filtered))
  }
  const models = props.filtered
    ? (props.filtered.by_model ?? [])
    : (props.stats.by_model ?? [])
  const modelTitle = props.filtered ? t('By model (filtered)') : t('By model')
  return (
    <div className='space-y-3'>
      <StatisticsPanel columnsClassName='lg:grid-cols-5' sections={sections} />
      <p className='text-muted-foreground text-xs'>
        {t(
          'Storage includes uploaded rawdata still on disk. Only unexported records count toward the 10 GiB JSONL threshold.'
        )}
      </p>
      {models.length > 0 && (
        <ModelStatsTable title={modelTitle} models={models} />
      )}
    </div>
  )
}
