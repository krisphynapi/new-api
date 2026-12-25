import { describe, expect, test } from 'vitest'

import { isRequestBilledWithoutTokenUsage } from '../format'

describe('isRequestBilledWithoutTokenUsage', () => {
  test('hides legacy placeholder 1/0 and new estimated prompt-only request logs', () => {
    expect(
      isRequestBilledWithoutTokenUsage(
        { prompt_tokens: 1, completion_tokens: 0 },
        { billing_unit: 'request', fixed_price: 1 }
      )
    ).toBe(true)
    expect(
      isRequestBilledWithoutTokenUsage(
        { prompt_tokens: 18, completion_tokens: 0 },
        { billing_unit: 'request', fixed_price: 1 }
      )
    ).toBe(true)
  })

  test('keeps real upstream image token usage visible', () => {
    expect(
      isRequestBilledWithoutTokenUsage(
        { prompt_tokens: 1763, completion_tokens: 1650 },
        { billing_unit: 'request', fixed_price: 1 }
      )
    ).toBe(false)
  })

  test('keeps normal token-billed logs untouched', () => {
    expect(
      isRequestBilledWithoutTokenUsage(
        { prompt_tokens: 100, completion_tokens: 0 },
        { billing_unit: 'token' }
      )
    ).toBe(false)
    expect(
      isRequestBilledWithoutTokenUsage(
        { prompt_tokens: 100, completion_tokens: 20 },
        undefined
      )
    ).toBe(false)
  })
})
