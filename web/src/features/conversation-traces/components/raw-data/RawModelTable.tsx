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

For commercial licensing, please contact support@quantumnous.com
*/
import { useTranslation } from 'react-i18next'

import { Progress } from '@/components/ui/progress'
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table'
import { toIntlLocale } from '@/i18n/languages'
import { formatBytes, formatNumber } from '@/lib/format'

import type { RawModelAnalytics } from '../../api'
import { clampPercent } from './shared'

export interface RawModelTableProps {
  models: RawModelAnalytics[]
}

function MetricLines(props: {
  primary: string
  secondary?: string
  align?: 'left' | 'right'
}) {
  return (
    <div
      className={`space-y-0.5 ${props.align === 'right' ? 'text-right' : ''}`}
    >
      <div className='text-sm font-medium tabular-nums'>{props.primary}</div>
      {props.secondary ? (
        <div className='text-muted-foreground text-xs tabular-nums'>
          {props.secondary}
        </div>
      ) : null}
    </div>
  )
}

export function RawModelTable(props: RawModelTableProps) {
  const { t, i18n } = useTranslation()
  const locale = toIntlLocale(i18n.resolvedLanguage || i18n.language)
  const { models } = props

  if (models.length === 0) return null

  function deliveryLines(
    bytes: number,
    files: number,
    records: number,
    unknownFiles: number
  ) {
    const recordSuffix = unknownFiles > 0 ? '*' : ''
    return (
      <MetricLines
        align='right'
        primary={formatBytes(bytes, locale)}
        secondary={`${formatNumber(files, locale)} ${t('Files')} · ${formatNumber(records, locale)}${recordSuffix} ${t('Records')}`}
      />
    )
  }

  return (
    <div className='overflow-x-auto rounded-lg border'>
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>{t('Model')}</TableHead>
            <TableHead className='text-right'>
              {t('Historical collected')}
            </TableHead>
            <TableHead className='text-right'>{t('Current local')}</TableHead>
            <TableHead className='text-right'>
              {t('Current unpackaged')}
            </TableHead>
            <TableHead className='text-right'>{t('Uploaded to S3')}</TableHead>
            <TableHead className='text-right'>{t('Disk backup')}</TableHead>
            <TableHead className='text-right'>
              {t('Share of collected')}
            </TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {models.map((model) => {
            const shareValue = Number.isFinite(model.share)
              ? clampPercent(model.share * 100)
              : 0
            const shareLabel = `${shareValue.toFixed(1)}%`
            return (
              <TableRow key={model.model}>
                <TableCell className='max-w-[180px] truncate font-medium'>
                  <span title={model.model}>{model.model || t('Unknown')}</span>
                </TableCell>
                <TableCell className='text-right'>
                  <MetricLines
                    align='right'
                    primary={formatBytes(model.collected_bytes, locale)}
                    secondary={`${formatNumber(model.collected_records, locale)} ${t('records')}`}
                  />
                </TableCell>
                <TableCell className='text-right'>
                  <MetricLines
                    align='right'
                    primary={formatBytes(model.current_bytes, locale)}
                    secondary={`${formatNumber(model.current_records, locale)} ${t('records')}`}
                  />
                </TableCell>
                <TableCell className='text-right'>
                  <MetricLines
                    align='right'
                    primary={formatBytes(model.unexported_bytes, locale)}
                    secondary={`${formatNumber(model.unexported_records, locale)} ${t('records')}`}
                  />
                </TableCell>
                <TableCell className='text-right'>
                  {deliveryLines(
                    model.s3_bytes,
                    model.s3_files,
                    model.s3_records,
                    model.s3_unknown_record_files
                  )}
                </TableCell>
                <TableCell className='text-right'>
                  {deliveryLines(
                    model.archive_bytes,
                    model.archive_files,
                    model.archive_records,
                    model.archive_unknown_record_files
                  )}
                </TableCell>
                <TableCell className='text-right'>
                  <div className='flex flex-col items-end gap-1'>
                    <span className='text-sm font-medium tabular-nums'>
                      {shareLabel}
                    </span>
                    <Progress
                      value={shareValue}
                      className='h-1.5 w-24'
                      aria-label={`${model.model || t('Unknown')}: ${shareLabel}`}
                    />
                  </div>
                </TableCell>
              </TableRow>
            )
          })}
        </TableBody>
      </Table>
    </div>
  )
}
