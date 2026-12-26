import { useTranslation } from 'react-i18next'

import { Button } from '@/components/ui/button'
import { toIntlLocale } from '@/i18n/languages'
import { formatBytes, formatNumber } from '@/lib/format'

import type { TraceStats } from '../api'
import { StatisticsPanel, type StatisticsSection } from './StatisticsPanel'

type StatsProps = {
  stats: TraceStats
  filtered?: TraceStats
  busy: boolean
  onUpdate: () => void
}

export function TraceStatistics(props: StatsProps) {
  const { t, i18n } = useTranslation()
  const locale = toIntlLocale(i18n.resolvedLanguage || i18n.language)
  const section = (title: string, stats: TraceStats): StatisticsSection => {
    const allPending =
      stats.pending > 0 && stats.pending === stats.conversations
    return {
      title,
      metrics: [
        {
          label: t('Conversations'),
          value: formatNumber(stats.conversations, locale),
        },
        {
          label: t('Storage used'),
          value: formatBytes(stats.size, locale),
        },
        {
          label: t('Turns'),
          value: allPending ? '—' : formatNumber(stats.turns, locale),
        },
        {
          label: t('Messages'),
          value: allPending ? '—' : formatNumber(stats.messages, locale),
        },
        {
          label: t('Requests'),
          value: formatNumber(stats.events, locale),
        },
        {
          label: t('Tool calls'),
          value: allPending ? '—' : formatNumber(stats.tool_calls, locale),
        },
      ],
      note:
        stats.pending > 0
          ? t('Statistics pending: {{pending}}. Totals may be incomplete.', {
              pending: formatNumber(stats.pending, locale),
            })
          : undefined,
    }
  }
  const sections = [section(t('All conversations'), props.stats)]
  if (props.filtered) {
    sections.push(section(t('Filtered results'), props.filtered))
  }
  const pending = props.stats.pending > 0 || (props.filtered?.pending ?? 0) > 0
  return (
    <StatisticsPanel
      sections={sections}
      footer={
        pending ? (
          <Button
            size='sm'
            variant='outline'
            disabled={props.busy}
            onClick={props.onUpdate}
          >
            {t('Update statistics')}
          </Button>
        ) : undefined
      }
    />
  )
}
