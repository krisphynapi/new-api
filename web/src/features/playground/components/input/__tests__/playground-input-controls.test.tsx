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
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import i18next from 'i18next'
import { beforeAll, describe, expect, test, vi } from 'vitest'

import { PromptInputProvider } from '@/components/ai-elements/prompt-input'

import { DEFAULT_CONFIG, DEFAULT_PARAMETER_ENABLED } from '../../../constants'
import type { GroupOption, ModelOption } from '../../../types'
import { PlaygroundInputControls } from '../playground-input-controls'

vi.mock('@/hooks/use-mobile', () => ({ useIsMobile: () => true }))

// jsdom does not implement pointer capture used by the mobile Drawer.
Object.defineProperty(HTMLElement.prototype, 'setPointerCapture', {
  configurable: true,
  value: () => {},
})

const groups: GroupOption[] = [
  { label: 'default', value: 'default', ratio: 1 },
  { label: 'workbuddy', value: 'workbuddy', ratio: 0.029 },
]
const models: ModelOption[] = [
  { label: 'glm-5.3-flash', value: 'glm-5.3-flash' },
  { label: 'gpt-4o', value: 'gpt-4o' },
]

const baseProps = {
  config: { ...DEFAULT_CONFIG, group: 'workbuddy', model: 'glm-5.3-flash' },
  disabled: false,
  groups,
  groupValue: 'workbuddy',
  isGenerating: false,
  isModelLoading: false,
  mode: 'chat' as const,
  modeVoices: [],
  models,
  modelValue: 'glm-5.3-flash',
  onConfigChange: () => undefined,
  onGroupChange: () => undefined,
  onModeChange: () => undefined,
  onModelChange: () => undefined,
  onParameterEnabledChange: () => undefined,
  parameterEnabled: DEFAULT_PARAMETER_ENABLED,
  text: '',
  tools: <span data-testid='tools-slot' />,
}

describe('playground mobile toolbar (spec213)', () => {
  beforeAll(() => {
    i18next.addResourceBundle('en', 'translation', {
      Model: 'Model',
      Group: 'Group',
      'Select Model': 'Select Model',
    })
  })

  test('mobile keeps our own selectors and adds one settings entry', () => {
    render(
      <PromptInputProvider>
        <PlaygroundInputControls {...baseProps} />
      </PromptInputProvider>
    )

    // 分组/模型仍在一排里可见（图标形态）。
    expect(
      screen.getByTestId('playground-mobile-selectors')
    ).toBeInTheDocument()
    // 内置工具收进设置入口，不再占用行内空间。
    expect(screen.getByTestId('playground-mobile-settings')).toBeInTheDocument()
    expect(
      screen.queryByTestId('playground-mobile-model-pill')
    ).not.toBeInTheDocument()
  })

  test('desktop selectors stay available for wide screens', () => {
    render(
      <PromptInputProvider>
        <PlaygroundInputControls {...baseProps} />
      </PromptInputProvider>
    )

    expect(
      screen.getByTestId('playground-desktop-selectors')
    ).toBeInTheDocument()
  })

  test('shows vendors and groups inside one menu and switches the group', async () => {
    const user = userEvent.setup()
    const onGroupChange = vi.fn()
    render(
      <PromptInputProvider>
        <PlaygroundInputControls
          {...baseProps}
          groupValue='workbuddy'
          onGroupChange={onGroupChange}
          groupCategories={{
            categories: [
              { id: 'openai', name: 'OpenAI', icon: 'OpenAI' },
              {
                id: 'anthropic',
                name: 'Anthropic / Claude',
                icon: 'Claude.Color',
              },
            ],
            assignments: {
              default: 'openai',
              workbuddy: 'anthropic',
            },
          }}
        />
      </PromptInputProvider>
    )

    const vendorGroupTrigger = screen.getAllByRole('combobox', {
      name: /^Model Group/,
    })[0]
    expect(vendorGroupTrigger).toHaveTextContent('Anthropic / Claude')
    expect(vendorGroupTrigger).toHaveTextContent('workbuddy')

    await user.click(vendorGroupTrigger)

    const openaiCard = await screen.findByRole('button', { name: /OpenAI/ })
    expect(await screen.findByPlaceholderText('Search groups...')).toBeVisible()
    await user.click(openaiCard)
    expect(onGroupChange).toHaveBeenCalledWith('default')
  })

  test('selects a group from the same vendor menu', async () => {
    const user = userEvent.setup()
    const onGroupChange = vi.fn()
    render(
      <PromptInputProvider>
        <PlaygroundInputControls {...baseProps} onGroupChange={onGroupChange} />
      </PromptInputProvider>
    )

    await user.click(
      screen.getAllByRole('combobox', { name: /^Model Group/ })[0]
    )
    const groupItem = [
      ...document.querySelectorAll<HTMLElement>('[data-slot="command-item"]'),
    ].find((candidate) => candidate.textContent?.includes('workbuddy'))
    expect(groupItem).toBeDefined()
    await user.click(groupItem as HTMLElement)

    expect(onGroupChange).toHaveBeenCalledWith('workbuddy')
  })

  test('shows models and thinking effort inside one menu', async () => {
    const user = userEvent.setup()
    const onConfigChange = vi.fn()
    const onModelChange = vi.fn()
    render(
      <PromptInputProvider>
        <PlaygroundInputControls
          {...baseProps}
          onConfigChange={onConfigChange}
          onModelChange={onModelChange}
        />
      </PromptInputProvider>
    )

    await user.click(screen.getAllByRole('combobox', { name: /^Model:/ })[0])

    expect(await screen.findByText('Thinking effort')).toBeVisible()
    expect(
      [
        ...document.querySelectorAll<HTMLElement>('[data-slot="command-item"]'),
      ].some((candidate) => candidate.textContent?.includes('glm-5.3-flash'))
    ).toBe(true)
    await user.click(screen.getByRole('button', { name: 'High' }))
    expect(onConfigChange).toHaveBeenCalledWith('reasoning_effort', 'high')

    const modelItem = [
      ...document.querySelectorAll<HTMLElement>('[data-slot="command-item"]'),
    ].find((candidate) => candidate.textContent?.includes('gpt-4o'))
    expect(modelItem).toBeDefined()
    await user.click(modelItem as HTMLElement)
    expect(onModelChange).toHaveBeenCalledWith('gpt-4o')
  })
})
