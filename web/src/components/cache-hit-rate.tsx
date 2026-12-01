import { useTranslation } from 'react-i18next'

import { toIntlLocale } from '@/i18n/languages'
import { formatNumber } from '@/lib/format'
import { cn } from '@/lib/utils'

export function CacheHitRate(props: {
  value?: number | null
  className?: string
}) {
  const { t, i18n } = useTranslation()
  const value = props.value
  const valid = value != null && Number.isFinite(value)
  let color = 'text-muted-foreground'
  if (valid) {
    color = 'text-red-600 dark:text-red-400'
    if (value >= 80) color = 'text-emerald-600 dark:text-emerald-400'
    else if (value >= 65) color = 'text-amber-600 dark:text-amber-400'
  }
  return (
    <span
      className={cn(
        'whitespace-nowrap text-xs tabular-nums',
        color,
        props.className
      )}
      title={t('Cache hit rate')}
    >
      {valid
        ? `${formatNumber(value, toIntlLocale(i18n.resolvedLanguage || i18n.language))}% cache`
        : '—'}
    </span>
  )
}
