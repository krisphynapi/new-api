import { describe, expect, it } from 'vitest'

import { formatQuota } from '../format'

describe('formatQuota (spec 190)', () => {
  it('renders quota as USD using the 500000 quota/USD ratio', () => {
    expect(formatQuota(500_000)).toBe('$1.00')
    expect(formatQuota(1_250_000)).toBe('$2.50')
    expect(formatQuota(500_000_000)).toBe('$1.00K')
  })

  it('keeps sub-dollar amounts in raw quota units', () => {
    expect(formatQuota(5_000)).toBe('5,000 q')
  })

  it('falls back to 0 for empty or invalid input', () => {
    expect(formatQuota(0)).toBe('0')
    expect(formatQuota(-1)).toBe('0')
    expect(formatQuota(Number.NaN)).toBe('0')
  })
})
