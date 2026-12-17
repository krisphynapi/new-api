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
// Message types
export type MessageRole = 'user' | 'assistant' | 'system'

export type MessageStatus = 'loading' | 'streaming' | 'complete' | 'error'

export type MessageVersion = {
  id: string
  content: string
}

export type PlaygroundAttachment = {
  filename?: string
  mediaType?: string
  size?: number
  /** Data URL kept in the active playground session only. */
  url: string
}

export type PlaygroundMessageLayoutMode = 'alternating' | 'left'

// Playground mode: chat plus direct media generation (spec 208).
export type PlaygroundMode = 'chat' | 'image' | 'audio' | 'video'

export type MediaKind = 'image' | 'audio' | 'video'

export type MessageMedia = {
  kind: MediaKind
  /** Ready-to-render source: https URL or data/blob URL. */
  url?: string
  /** Multiple images produced by a single request (n > 1). */
  urls?: string[]
  /** IndexedDB asset keys aligned with urls for multi-image payloads. */
  assetKeys?: string[]
  /** Generation status for video tasks. */
  status: 'pending' | 'ready' | 'error'
  /** Video task id used for progress polling. */
  taskId?: string
  /** IndexedDB asset key for binary media (audio/image), persists across reloads. */
  assetKey?: string
  /** Seconds requested for video generation. */
  seconds?: number
  /** Failure text when status is error. */
  errorText?: string
}

export interface Message {
  key: string
  from: MessageRole
  versions: MessageVersion[]
  createdAt?: number
  startedAt?: number
  completedAt?: number
  durationMs?: number
  sources?: { href: string; title: string }[]
  attachments?: PlaygroundAttachment[]
  media?: MessageMedia
  reasoning?: {
    content: string
    duration: number
    startedAt?: number
    completedAt?: number
    durationMs?: number
  }
  isReasoningStreaming?: boolean
  isReasoningComplete?: boolean
  isContentComplete?: boolean
  status?: MessageStatus
  errorCode?: string | null
}

// API payload types
export interface ChatCompletionMessage {
  role: MessageRole
  content: string | ContentPart[]
}

export interface ContentPart {
  type: 'text' | 'image_url' | 'file'
  text?: string
  image_url?: {
    url: string
  }
  file?: {
    filename?: string
    file_data: string
  }
}

export interface ChatCompletionRequest {
  model: string
  group?: string
  messages: ChatCompletionMessage[]
  stream: boolean
  temperature?: number
  top_p?: number
  max_tokens?: number
  frequency_penalty?: number
  presence_penalty?: number
  seed?: number
  reasoning_effort?: string
  web_search_options?: {
    search_context_size: 'medium'
  }
}

export interface ChatCompletionChunk {
  id: string
  object: string
  created: number
  model: string
  choices: Array<{
    index: number
    delta: {
      role?: MessageRole
      content?: string
      reasoning_content?: string | null
      reasoning?: string | null
    }
    finish_reason: string | null
  }>
}

export interface ChatCompletionResponse {
  id: string
  object: string
  created: number
  model: string
  choices: Array<{
    index: number
    message: {
      role: MessageRole
      content: string
      reasoning_content?: string | null
      reasoning?: string | null
    }
    finish_reason: string
  }>
  usage?: {
    prompt_tokens: number
    completion_tokens: number
    total_tokens: number
  }
}

// Configuration types
export interface PlaygroundConfig {
  model: string
  group: string
  temperature: number
  top_p: number
  max_tokens: number
  frequency_penalty: number
  presence_penalty: number
  seed: number | null
  stream: boolean
  /** Enable native hosted web search when the selected channel/model supports it. */
  webSearch: boolean
  /** OpenAI reasoning effort for chat requests; null keeps it unset. */
  reasoning_effort: string | null
  /** Current playground mode: chat or direct media generation. */
  mode: PlaygroundMode
  /** Image size for image generation. */
  imageSize: string
  /** How many images to generate per request (n), 1-4. */
  imageCount: number
  /** Voice for audio speech generation. */
  voice: string
  /** Duration in seconds for video generation. */
  videoSeconds: number
}

export interface ParameterEnabled {
  temperature: boolean
  top_p: boolean
  max_tokens: boolean
  frequency_penalty: boolean
  presence_penalty: boolean
  seed: boolean
}

// Model and group options
export interface ModelOption {
  label: string
  value: string
}

export interface GroupOption {
  label: string
  value: string
  ratio: number | string
  desc?: string
}
