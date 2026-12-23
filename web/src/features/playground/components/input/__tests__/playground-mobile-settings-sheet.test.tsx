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
import { PlaygroundMobileSettingsSheet } from '../playground-mobile-settings-sheet'

function renderSheet(
  overrides: Partial<
    React.ComponentProps<typeof PlaygroundMobileSettingsSheet>
  > = {}
) {
  const props = {
    section: 'tools' as const,
    config: DEFAULT_CONFIG,
    disabled: false,
    hasMessages: true,
    onClearMessages: vi.fn(),
    onConfigChange: vi.fn(),
    onParameterEnabledChange: vi.fn(),
    parameterEnabled: DEFAULT_PARAMETER_ENABLED,
    ...overrides,
  }
  render(
    <PromptInputProvider>
      <PlaygroundMobileSettingsSheet {...props} />
    </PromptInputProvider>
  )
  return props
}

describe('playground mobile settings sheet (spec255 拆分入口)', () => {
  beforeAll(() => {
    i18next.addResourceBundle('en', 'translation', {
      'Tools & parameters': 'Tools & parameters',
      'Parameter settings': 'Parameter settings',
      Temperature: 'Temperature',
      Tools: 'Tools',
      'Upload file': 'Upload file',
      'Upload photo': 'Upload photo',
      'Take screenshot': 'Take screenshot',
      'Take photo': 'Take photo',
      Search: 'Search',
      'Clear chat history': 'Clear chat history',
      'Clear chat history?': 'Clear chat history?',
      Clear: 'Clear',
      Descriptions: 'Descriptions',
    })
  })

  test('参数入口只展示参数设置，不再混入工具', async () => {
    const user = userEvent.setup()
    renderSheet({ section: 'parameters' })

    await user.click(screen.getByRole('button', { name: 'Parameter settings' }))

    expect(await screen.findByText('Temperature')).toBeVisible()
    expect(screen.queryByText('Upload file')).not.toBeInTheDocument()
    expect(screen.queryByText('Search')).not.toBeInTheDocument()
  })

  test('工具入口只展示工具，不再混入参数设置', async () => {
    const user = userEvent.setup()
    renderSheet({ section: 'tools' })

    await user.click(screen.getByRole('button', { name: 'Tools' }))

    expect(await screen.findByText('Upload file')).toBeVisible()
    expect(screen.getByText('Upload photo')).toBeVisible()
    expect(screen.getByText('Search')).toBeVisible()
    expect(screen.queryByText('Temperature')).not.toBeInTheDocument()
  })

  test('collects thinking effort inside parameter settings', async () => {
    const user = userEvent.setup()
    renderSheet({ section: 'parameters' })

    await user.click(screen.getByRole('button', { name: 'Parameter settings' }))

    expect(await screen.findByText('Temperature')).toBeVisible()
    expect(await screen.findByText('Thinking effort')).toBeVisible()
  })

  test('clear chat stays available behind a confirmation', async () => {
    const user = userEvent.setup()
    const props = renderSheet({ section: 'tools' })

    await user.click(screen.getByRole('button', { name: 'Tools' }))
    await user.click(await screen.findByText('Clear chat history'))
    await user.click(await screen.findByRole('button', { name: 'Clear' }))

    expect(props.onClearMessages).toHaveBeenCalled()
  })

  test('search switch reports the selected state change', async () => {
    const user = userEvent.setup()
    const props = renderSheet({ section: 'tools' })

    await user.click(screen.getByRole('button', { name: 'Tools' }))
    const searchButton = await screen.findByRole('button', { name: 'Search' })
    expect(searchButton).toHaveAttribute('aria-pressed', 'false')

    await user.click(searchButton)
    expect(props.onConfigChange).toHaveBeenCalledWith('webSearch', true)
  })
})
