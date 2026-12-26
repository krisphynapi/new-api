import { useTranslation } from 'react-i18next'

import { toIntlLocale } from '@/i18n/languages'
import { formatBytes, formatNumber } from '@/lib/format'

import type { RawTraceStats } from '../api'
import { StatisticsPanel, type StatisticsSection } from './StatisticsPanel'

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
  return (
    <StatisticsPanel columnsClassName='lg:grid-cols-5' sections={sections} />
  )
}
