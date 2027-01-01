import { cleanup, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, expect, test } from 'vitest'

import {
  PromptInput,
  PromptInputProvider,
  PromptInputTextarea,
} from '@/components/ai-elements/prompt-input'
import { InputGroupButton } from '@/components/ui/input-group'
import { PELICAN_CHALLENGE_PROMPTS } from '@/features/playground/challenge-prompts'
import enLocale from '@/i18n/locales/en.json'
import zhLocale from '@/i18n/locales/zh.json'

import { PlaygroundEmptyState } from '../playground-empty-state'

afterEach(cleanup)

test('an empty prompt stays editable and undimmed with Send disabled', async () => {
  const user = userEvent.setup()
  render(
    <PromptInputProvider>
      <PromptInput onSubmit={() => {}}>
        <PromptInputTextarea />
        <InputGroupButton disabled>Send</InputGroupButton>
      </PromptInput>
    </PromptInputProvider>
  )
  expect(screen.getByRole('button', { name: 'Send' })).toBeDisabled()
  const box = screen.getByRole('textbox')
  expect(box.closest('[data-slot="input-group"]')).not.toHaveClass(
    'has-disabled:opacity-50'
  )
  await user.type(box, 'hello')
  expect(box).toHaveValue('hello')
})

test.each([
  ['Chinese', '鹈鹕'],
  ['English', 'pelican'],
])(
  'choosing %s fills a standalone animated HTML request',
  async (language, subject) => {
    const user = userEvent.setup()
    render(
      <PromptInputProvider>
        <PlaygroundEmptyState showChallenges onSelectPrompt={() => {}} />
        <PromptInput onSubmit={() => {}}>
          <PromptInputTextarea />
        </PromptInput>
      </PromptInputProvider>
    )
    await user.click(
      screen.getByRole('button', {
        name: `Pelican HTML animation (${language})`,
      })
    )
    const box = screen.getByRole<HTMLTextAreaElement>('textbox')
    await waitFor(() => expect(box.value).toContain(subject))
    for (const term of ['HTML', 'CSS', 'SVG', '2D']) {
      expect(box.value).toContain(term)
    }
  }
)

test('challenge prompts stay in sync with the en and zh locale files', () => {
  const key =
    'Create a complete HTML document with an animated SVG pelican riding a bicycle'
  expect(PELICAN_CHALLENGE_PROMPTS.en).toBe(enLocale.translation[key])
  expect(PELICAN_CHALLENGE_PROMPTS.zhCN).toBe(zhLocale.translation[key])
})
