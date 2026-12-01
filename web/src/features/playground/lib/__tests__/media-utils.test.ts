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

import {
  createMediaUserMessage,
  isVideoTaskReady,
  isVideoTaskTerminal,
  normalizeVideoTaskResponse,
} from '../media/media-utils'

describe('normalizeVideoTaskResponse', () => {
  test('extracts the top-level url field', () => {
    const task = normalizeVideoTaskResponse({
      id: 'task_1',
      status: 'completed',
      url: 'https://cdn.example/video.mp4',
    })
    expect(task.id).toBe('task_1')
    expect(task.status).toBe('completed')
    expect(task.url).toBe('https://cdn.example/video.mp4')
  })

  test('falls back to nested data[0].url and metadata.url variants', () => {
    const nested = normalizeVideoTaskResponse({
      id: 'task_2',
      status: 'SUCCESS',
      data: [{ url: 'https://cdn.example/a.mp4' }],
    })
    expect(nested.url).toBe('https://cdn.example/a.mp4')

    const metadata = normalizeVideoTaskResponse({
      id: 'task_3',
      status: 'completed',
      metadata: { url: 'https://cdn.example/b.mp4' },
    })
    expect(metadata.url).toBe('https://cdn.example/b.mp4')
  })

  test('ignores non-http url-like fields', () => {
    const task = normalizeVideoTaskResponse({
      id: 'task_4',
      status: 'queued',
      url: 'videos/task_4/content',
    })
    expect(task.url).toBeUndefined()
  })

  test('surfaces the upstream failure reason', () => {
    const task = normalizeVideoTaskResponse({
      id: 'task_5',
      status: 'FAILURE',
      fail_reason: 'upstream rejected the prompt',
    })
    expect(task.errorText).toBe('upstream rejected the prompt')
  })
})

describe('video task status helpers', () => {
  test('treats completed/succeeded/success as ready', () => {
    expect(isVideoTaskReady('completed')).toBe(true)
    expect(isVideoTaskReady('SUCCESS')).toBe(true)
    expect(isVideoTaskReady('queued')).toBe(false)
  })

  test('treats failed/error as terminal without ready', () => {
    expect(isVideoTaskTerminal('failed')).toBe(true)
    expect(isVideoTaskTerminal('error')).toBe(true)
    expect(isVideoTaskTerminal('in_progress')).toBe(false)
    expect(isVideoTaskReady('failed')).toBe(false)
  })
})

describe('createMediaUserMessage', () => {
  test('labels the prompt with the media kind', () => {
    const message = createMediaUserMessage('a cat', 123, 'video')
    expect(message.from).toBe('user')
    expect(message.versions[0].content).toBe('[视频生成] a cat')
  })
})
