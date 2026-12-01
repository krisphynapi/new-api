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
import { describe, expect, test } from 'vitest'

import { getCacheRatePercent } from '../format'

describe('getCacheRatePercent', () => {
  test('reports 100% when the whole OpenAI prompt is served from cache', () => {
    // OpenAI-style prompt_tokens already contains the cached portion.
    expect(getCacheRatePercent(198756, { cache_tokens: 197888 })).toBe(99.563)
  })

  test('does not halve the rate when OpenAI prompt_tokens includes cache hits', () => {
    // 50000 of 100000 input tokens were cached; the old
    // cache/(prompt+cache) formula returned ~33%, the correct rate is 50%.
    expect(getCacheRatePercent(100000, { cache_tokens: 50000 })).toBe(50)
  })

  test('keeps three decimal places without integer rounding', () => {
    // 197888 / 198756 = 99.56324... -> 99.563,整数四舍五入会丢掉精度。
    expect(getCacheRatePercent(198756, { cache_tokens: 197888 })).toBe(99.563)
    expect(getCacheRatePercent(3, { cache_tokens: 1 })).toBe(33.333)
  })

  test('adds cache read and write to the Claude total input', () => {
    // Claude Messages prompt_tokens excludes cache; total input is
    // prompt + cache read + cache write.
    expect(
      getCacheRatePercent(1000, {
        claude: true,
        cache_tokens: 500,
        cache_creation_tokens: 500,
      })
    ).toBe(25)
  })

  test('prefers the split 5m/1h cache write tokens for the Claude total', () => {
    expect(
      getCacheRatePercent(1000, {
        claude: true,
        cache_tokens: 1000,
        cache_creation_tokens_5m: 300,
        cache_creation_tokens_1h: 700,
      })
    ).toBe(33.333)
  })

  test('returns 0 when nothing was served from cache', () => {
    expect(getCacheRatePercent(5000, { cache_creation_tokens: 800 })).toBe(0)
    expect(getCacheRatePercent(5000, null)).toBe(0)
  })

  test('returns 0 when there is no input token at all', () => {
    expect(getCacheRatePercent(0, { cache_tokens: 0 })).toBe(0)
  })
})
