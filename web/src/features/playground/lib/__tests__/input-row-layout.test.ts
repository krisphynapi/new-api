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

import { getInputControlState } from '../input/input-control-utils'
import { DEFAULT_CONFIG } from '../../constants'
import type { GroupOption, ModelOption } from '../../types'

const groups: GroupOption[] = [{ label: 'default', value: 'default', ratio: 1 }]
const models: ModelOption[] = [{ label: 'gpt-4o', value: 'gpt-4o' }]

describe('playground single-row controls (spec 208)', () => {
  test('selectors stay enabled alongside tools when text is present', () => {
    const state = getInputControlState({
      disabled: false,
      groups,
      hasStopHandler: true,
      isGenerating: false,
      isModelLoading: false,
      models,
      text: 'a cat',
    })
    // 单行并排布局下：选择器不因输入文本禁用（旧布局的换行让位逻辑已移除）。
    expect(state.isSelectorDisabled).toBe(false)
    expect(state.canSubmit).toBe(true)
    expect(state.shouldShowStop).toBe(false)
  })

  test('stop replaces send only while generating', () => {
    const generating = getInputControlState({
      disabled: true,
      groups,
      hasStopHandler: true,
      isGenerating: true,
      isModelLoading: false,
      models,
      text: '',
    })
    expect(generating.shouldShowStop).toBe(true)

    const idle = getInputControlState({
      disabled: false,
      groups,
      hasStopHandler: true,
      isGenerating: false,
      isModelLoading: false,
      models,
      text: '',
    })
    expect(idle.shouldShowStop).toBe(false)
    expect(idle.canSubmit).toBe(false)
  })

  test('default config keeps chat mode with no effort override', () => {
    expect(DEFAULT_CONFIG.mode).toBe('chat')
    expect(DEFAULT_CONFIG.reasoning_effort).toBeNull()
  })
})
