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

import { DEFAULT_CONFIG } from '../../constants'
import type { Message } from '../../types'
import { buildChatCompletionPayload } from '../streaming/payload-builder'

function createUserMessage(content: string): Message {
  return {
    key: 'user-1',
    from: 'user',
    versions: [{ id: 'v1', content }],
    createdAt: 1,
  }
}

const ALL_DISABLED = {
  temperature: false,
  top_p: false,
  max_tokens: false,
  frequency_penalty: false,
  presence_penalty: false,
  seed: false,
}

describe('buildChatCompletionPayload reasoning effort', () => {
  test('includes reasoning_effort when an effort is selected', () => {
    const payload = buildChatCompletionPayload(
      [createUserMessage('hi')],
      { ...DEFAULT_CONFIG, reasoning_effort: 'high' },
      ALL_DISABLED
    )
    expect(payload.reasoning_effort).toBe('high')
  })

  test('omits reasoning_effort when it is null (default)', () => {
    const payload = buildChatCompletionPayload(
      [createUserMessage('hi')],
      { ...DEFAULT_CONFIG, reasoning_effort: null },
      ALL_DISABLED
    )
    expect(payload.reasoning_effort).toBeUndefined()
    expect(payload).not.toHaveProperty('reasoning_effort')
  })
})

test('converts non-image files to text and keeps image_url', () => {
  const helloBase64 = btoa('console.log("hello")')
  const payload = buildChatCompletionPayload(
    [
      {
        ...createUserMessage('Review these attachments'),
        attachments: [
          {
            filename: 'image.png',
            mediaType: 'image/png',
            url: 'data:image/png;base64,AAAA',
          },
          {
            filename: 'index.ts',
            mediaType: 'text/plain',
            url: `data:text/plain;base64,${helloBase64}`,
          },
        ],
      },
    ],
    DEFAULT_CONFIG,
    ALL_DISABLED
  )
  expect(payload.messages[0].content).toEqual([
    {
      type: 'text',
      text: 'Review these attachments\n\n[File: index.ts]\nconsole.log("hello")',
    },
    {
      type: 'image_url',
      image_url: { url: 'data:image/png;base64,AAAA' },
    },
  ])
})

test('converts text-only file attachments into plain string content', () => {
  const textBase64 = btoa('line 1\nline 2')
  const payload = buildChatCompletionPayload(
    [
      {
        ...createUserMessage('Summarize'),
        attachments: [
          {
            filename: 'notes.txt',
            mediaType: 'text/plain',
            url: `data:text/plain;base64,${textBase64}`,
          },
        ],
      },
    ],
    DEFAULT_CONFIG,
    ALL_DISABLED
  )

  expect(payload.messages[0].content).toBe(
    'Summarize\n\n[File: notes.txt]\nline 1\nline 2'
  )
})
