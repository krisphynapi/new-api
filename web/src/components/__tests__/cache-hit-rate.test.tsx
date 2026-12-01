import { render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'

import { CacheHitRate } from '../cache-hit-rate'

describe('cache hit rate', () => {
  it.each([
    [80, 'text-emerald-600'],
    [79.9, 'text-amber-600'],
    [65, 'text-amber-600'],
    [64.9, 'text-red-600'],
  ])('colors %s percent at the requested boundary', (value, color) => {
    render(<CacheHitRate value={value as number} />)
    expect(screen.getByTitle('Cache hit rate')).toHaveClass(color as string)
  })
  it('shows an unknown result for missing samples', () => {
    render(<CacheHitRate value={null} />)
    expect(screen.getByTitle('Cache hit rate')).toHaveTextContent('—')
  })
})
