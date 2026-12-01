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
import { nanoid } from 'nanoid'

import type { MessageMedia, Message } from '../../types'
import { MESSAGE_STATUS, MESSAGE_ROLES } from '../../constants'

const VIDEO_URL_KEYS = [
  'url',
  'video_url',
  'result_url',
  'download_url',
  'content_url',
] as const

const VIDEO_TERMINAL_STATUSES = new Set([
  'completed',
  'succeeded',
  'success',
  'failed',
  'failure',
  'error',
])

const VIDEO_READY_STATUSES = new Set(['completed', 'succeeded', 'success'])

function findVideoUrl(value: unknown, depth: number): string | undefined {
  if (depth > 3 || !value || typeof value !== 'object') return undefined

  const record = value as Record<string, unknown>
  for (const key of VIDEO_URL_KEYS) {
    const candidate = record[key]
    if (typeof candidate === 'string' && /^https?:\/\//i.test(candidate)) {
      return candidate
    }
  }

  if (Array.isArray(record.data)) {
    for (const item of record.data) {
      const found = findVideoUrl(item, depth + 1)
      if (found) return found
    }
  }

  for (const item of Object.values(record)) {
    if (item && typeof item === 'object' && !Array.isArray(item)) {
      const found = findVideoUrl(item, depth + 1)
      if (found) return found
    }
  }

  return undefined
}

function extractVideoError(data: Record<string, unknown>): string | undefined {
  if (typeof data.fail_reason === 'string' && data.fail_reason.trim()) {
    return data.fail_reason
  }
  if (typeof data.error === 'string' && data.error.trim()) {
    return data.error
  }
  const error = data.error
  if (error && typeof error === 'object') {
    const message = (error as Record<string, unknown>).message
    if (typeof message === 'string' && message.trim()) return message
  }
  return undefined
}

export type VideoTaskSnapshot = {
  id: string
  status: string
  progress?: number
  url?: string
  errorText?: string
}

/**
 * 归一化视频任务响应：不同插件渲染的字段名不一致，
 * 这里做一层宽容提取（url / video_url / result_url / data[].url / 嵌套对象）。
 */
export function normalizeVideoTaskResponse(data: unknown): VideoTaskSnapshot {
  const record = (data ?? {}) as Record<string, unknown>
  const id = typeof record.id === 'string' ? record.id : ''
  const status =
    typeof record.status === 'string' ? record.status.toLowerCase() : 'queued'
  const progress =
    typeof record.progress === 'number' ? record.progress : undefined
  return {
    id,
    status,
    progress,
    url: findVideoUrl(record, 0),
    errorText: extractVideoError(record),
  }
}

export function isVideoTaskTerminal(status: string): boolean {
  return VIDEO_TERMINAL_STATUSES.has(status.toLowerCase())
}

export function isVideoTaskReady(status: string): boolean {
  return VIDEO_READY_STATUSES.has(status.toLowerCase())
}

export function createMediaAssistantMessage(
  startedAt: number,
  media: MessageMedia
): Message {
  return {
    key: nanoid(),
    from: MESSAGE_ROLES.ASSISTANT,
    versions: [{ id: 'v1', content: '' }],
    createdAt: startedAt,
    startedAt,
    status: MESSAGE_STATUS.LOADING,
    media,
  }
}

export function createMediaUserMessage(
  prompt: string,
  createdAt: number,
  kind: MessageMedia['kind']
): Message {
  const labels: Record<MessageMedia['kind'], string> = {
    image: '[图像生成] ',
    audio: '[语音合成] ',
    video: '[视频生成] ',
  }
  return {
    key: nanoid(),
    from: MESSAGE_ROLES.USER,
    versions: [{ id: 'v1', content: `${labels[kind]}${prompt}` }],
    createdAt,
  }
}
