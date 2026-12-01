import { safeJsonParseWithValidation } from '../utils/json-parser'
import { isArray } from '../utils/json-validators'

export type EpayProviderRow = {
  id: string
  name: string
  address: string
  pid: string
  key: string
  enabled: boolean
}

export function parseEpayProviders(value: string): EpayProviderRow[] {
  const parsed = safeJsonParseWithValidation<unknown[]>(value, {
    fallback: [],
    validator: isArray,
    validatorMessage: 'Payment accounts must be a JSON array',
    context: 'epay providers',
  })
  const rows: EpayProviderRow[] = []
  for (const item of parsed) {
    if (typeof item !== 'object' || item === null) continue
    const row = item as Record<string, unknown>
    rows.push({
      id: typeof row.id === 'string' ? row.id : '',
      name: typeof row.name === 'string' ? row.name : '',
      address: typeof row.address === 'string' ? row.address : '',
      pid: typeof row.pid === 'string' ? row.pid : '',
      key: typeof row.key === 'string' ? row.key : '',
      enabled: row.enabled !== false,
    })
  }
  return rows
}

export function newEpayProviderId(): string {
  return `p${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`
}
