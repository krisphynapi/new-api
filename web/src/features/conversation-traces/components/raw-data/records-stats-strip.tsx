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
*/
import type { TFunction } from 'i18next'
import { useTranslation } from 'react-i18next'

import { toIntlLocale } from '@/i18n/languages'
import { formatBytes, formatNumber, formatPercent } from '@/lib/format'

import type { RawTraceStats } from '../../api'
import { StatisticsPanel, type StatisticsSection } from '../StatisticsPanel'

type RecordsStatsStripProps = {
  stats: RawTraceStats
  filtered?: RawTraceStats
}

function buildSection(
  title: string,
  stats: RawTraceStats,
  locale: string | undefined,
  t: TFunction
): StatisticsSection {
  const missingUsage = Math.max(stats.calls - stats.usage_calls, 0)
  const successRate =
    stats.calls > 0 ? (stats.success / stats.calls) * 100 : null
  return {
    title,
    metrics: [
      { label: t('Calls'), value: formatNumber(stats.calls, locale) },
      { label: t('Storage used'), value: formatBytes(stats.size, locale) },
      { label: t('Success rate'), value: formatPercent(successRate) },
      {
        label: t('Total tokens'),
        value: formatNumber(stats.total_tokens, locale),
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

/**
 * Compact per-step summary for the gateway records list: calls, storage,
 * success rate and token totals, split between the full corpus and the
 * active filtered result set.
 */
export function RecordsStatsStrip(props: RecordsStatsStripProps) {
  const { t, i18n } = useTranslation()
  const locale = toIntlLocale(i18n.resolvedLanguage || i18n.language)
  const sections = [buildSection(t('All raw logs'), props.stats, locale, t)]
  if (props.filtered) {
    sections.push(
      buildSection(t('Filtered results'), props.filtered, locale, t)
    )
  }
  return (
    <StatisticsPanel
      columnsClassName='sm:grid-cols-2 lg:grid-cols-4'
      sections={sections}
    />
  )
}
