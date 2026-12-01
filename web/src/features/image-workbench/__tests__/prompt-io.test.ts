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

import {
  exportPromptsAsText,
  parseCsvPrompts,
  parseImportedPrompts,
  randomSeed,
} from '../lib/prompt-io'

it('exports prompts as one per line and drops blanks', () => {
  expect(exportPromptsAsText(['a', '  ', 'b', ' c '])).toBe('a\nb\nc')
})

it('parses CSV rows and skips a header row', () => {
  const csv = 'prompt,note\n"a, b",x\nc,y'
  expect(parseCsvPrompts(csv)).toEqual(['a, b', 'c'])
})

it('keeps CSV rows when the header is not recognised', () => {
  expect(parseCsvPrompts('foo\nbar')).toEqual(['foo', 'bar'])
})

it('imports a txt file as one prompt per line', () => {
  expect(parseImportedPrompts('a\n\nb\n', 'prompts.txt')).toEqual(['a', 'b'])
})

it('imports a csv file with the csv parser', () => {
  expect(parseImportedPrompts('prompt\nhello', 'list.CSV')).toEqual(['hello'])
})

it('generates a seed inside the int32 range', () => {
  const seed = randomSeed()
  expect(Number.isInteger(seed)).toBe(true)
  expect(seed).toBeGreaterThanOrEqual(0)
  expect(seed).toBeLessThan(2 ** 31)
})
