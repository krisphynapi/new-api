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
  applyPromptVariables,
  extractPromptVariables,
} from '../lib/prompt-variables'

it('extracts unique variable names from a template', () => {
  expect(extractPromptVariables('a {style} b {style} c {subject} d')).toEqual([
    'style',
    'subject',
  ])
})

it('returns an empty list when the template has no variables', () => {
  expect(extractPromptVariables('plain prompt')).toEqual([])
})

it('replaces filled variables and keeps unfilled ones intact', () => {
  const template = '{style} portrait of {subject}'
  expect(
    applyPromptVariables(template, { style: 'watercolor', subject: 'a cat' })
  ).toBe('watercolor portrait of a cat')
  expect(applyPromptVariables(template, { style: 'watercolor' })).toBe(
    'watercolor portrait of {subject}'
  )
  expect(applyPromptVariables(template, { style: '  ' })).toBe(
    '{style} portrait of {subject}'
  )
})
