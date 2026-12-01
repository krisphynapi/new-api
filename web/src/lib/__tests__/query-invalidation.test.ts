import { describe, expect, it, vi } from 'vitest'

import { invalidateModelStatusViews } from '../query-invalidation'

describe('invalidateModelStatusViews', () => {
  it('invalidates model-monitor, pricing and cache-hit-rates queries', () => {
    const qc = { invalidateQueries: vi.fn() }
    invalidateModelStatusViews(qc as never)
    const keys = qc.invalidateQueries.mock.calls.map((c) => c[0].queryKey)
    expect(keys).toEqual([
      ['model-monitor'],
      ['pricing'],
      ['cache-hit-rates'],
    ])
  })
})
