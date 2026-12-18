/*
Copyright (C) 2023-2026 QuantumNous
GNU Affero General Public License v3.0+
*/
import dayjs from 'dayjs'

export function toNumber(value: unknown): number | null {
  if (value === null || value === undefined || value === '') return null
  if (typeof value === 'number') return Number.isFinite(value) ? value : null
  const parsed = Number(value)
  return Number.isFinite(parsed) ? parsed : null
}

export function isScalar(value: unknown): boolean {
  return ['string', 'number', 'boolean'].includes(typeof value)
}

export function scalarText(value: unknown): string {
  if (value === null || value === undefined) return ''
  if (isScalar(value)) return String(value)
  return ''
}

export function formatNumber(value: unknown, digits = 0): string {
  const num = toNumber(value)
  if (num === null) return '—'
  return num.toLocaleString(undefined, {
    maximumFractionDigits: digits,
    minimumFractionDigits: 0,
  })
}

export function formatCompactNumber(value: unknown): string {
  const num = toNumber(value)
  if (num === null) return '—'
  return new Intl.NumberFormat(undefined, {
    notation: 'compact',
    maximumFractionDigits: 1,
  }).format(num)
}

export function formatUsd(value: number, digits?: number): string {
  const abs = Math.abs(value)
  const computed =
    digits ?? (abs === 0 ? 2 : abs < 0.001 ? 6 : abs < 0.1 ? 4 : 2)
  return `$${value.toLocaleString(undefined, {
    minimumFractionDigits: computed,
    maximumFractionDigits: computed,
  })}`
}

// New API stores quota in quota units (default 500000 per USD). Aggregators
// that bill in USD report quota_unit = 1.
export function formatQuota(value: unknown, quotaUnit = 500000): string {
  const num = toNumber(value)
  if (num === null) return '—'
  const unit = quotaUnit > 0 ? quotaUnit : 500000
  if (unit === 1) return formatUsd(num)
  return formatUsd(num / unit)
}

export function formatPricePerMillion(value: unknown): string {
  const num = toNumber(value)
  if (num === null) return '—'
  if (num === 0) return '$0'
  return formatUsd(num, num < 1 ? 4 : 2)
}

export function formatTimestamp(value: unknown): string {
  const num = toNumber(value)
  if (num === null) return '—'
  if (num <= 0) return '—'
  const ms = num < 1e12 ? num * 1000 : num
  return dayjs(ms).format('YYYY-MM-DD HH:mm:ss')
}

export function formatTimestampShort(value: unknown): string {
  const num = toNumber(value)
  if (num === null) return '—'
  if (num <= 0) return '—'
  const ms = num < 1e12 ? num * 1000 : num
  return dayjs(ms).format('MM-DD HH:mm')
}

export function formatDuration(value: unknown): string {
  const num = toNumber(value)
  if (num === null) return '—'
  // Classic New API stores use_time in seconds; some panels return ms.
  if (num > 1000) return `${(num / 1000).toFixed(2)}s`
  if (num >= 1) return `${num.toFixed(2)}s`
  return `${Math.round(num * 1000)}ms`
}

export function extractUrlHost(raw: string): string {
  try {
    return new URL(raw).host
  } catch {
    return raw.replace(/^https?:\/\//, '').replace(/\/.*$/, '')
  }
}

export function typeLabelKey(type: string): string {
  switch (type) {
    case 'newapi':
      return 'New API'
    case 'oneapi':
      return 'OneAPI'
    case 'sub2api':
      return 'Sub2API'
    case 'aggregator':
      return 'Aggregator Platform'
    default:
      return type
  }
}

export function logTypeKey(value: unknown): string {
  const num = toNumber(value)
  switch (num) {
    case 1:
      return 'Top-up'
    case 2:
      return 'Consume'
    case 3:
      return 'Manage'
    case 4:
      return 'System'
    case 5:
      return 'Error'
    case 6:
      return 'Refund'
    case 7:
      return 'Login'
    case 8:
      return 'Error'
    default:
      return 'Unknown'
  }
}

export function roleLabelKey(value: unknown): string {
  const num = toNumber(value)
  switch (num) {
    case 1:
      return 'Common User'
    case 10:
    case 100:
      return 'Admin'
    case 1000:
      return 'Root'
    default:
      return ''
  }
}
