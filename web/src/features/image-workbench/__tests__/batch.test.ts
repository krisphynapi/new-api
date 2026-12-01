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
import { expect, it } from 'vitest'

import { parseBatchPrompts } from '../lib/batch'

it('splits one prompt per line and drops blanks', () => {
  expect(parseBatchPrompts('a cat\n\n  a dog  \n\n', 'lines')).toEqual([
    'a cat',
    'a dog',
  ])
})

it('keeps multi-line blocks together when parsing by blocks', () => {
  const raw = 'first line\nsecond line\n\nother block\n'
  expect(parseBatchPrompts(raw, 'blocks')).toEqual([
    'first line\nsecond line',
    'other block',
  ])
})

it('treats a separator line as a block boundary', () => {
  const raw = 'block one\n---\nblock two'
  expect(parseBatchPrompts(raw, 'blocks')).toEqual(['block one', 'block two'])
})

it('normalizes CRLF line endings', () => {
  expect(parseBatchPrompts('a\r\nb\r\n', 'lines')).toEqual(['a', 'b'])
})

it('returns an empty list for empty input', () => {
  expect(parseBatchPrompts('   \n\n  ', 'lines')).toEqual([])
  expect(parseBatchPrompts('', 'blocks')).toEqual([])
})
