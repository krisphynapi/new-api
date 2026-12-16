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
import type { PlaygroundWebSearchResult } from '../../api'
import type {
  ChatCompletionRequest,
  Message,
  PlaygroundConfig,
  ParameterEnabled,
} from '../../types'
import {
  formatMessageForAPI,
  getCurrentVersion,
  isValidMessage,
} from '../message/message-utils'

export function injectWebSearchResults(
  messages: Message[],
  results: PlaygroundWebSearchResult[]
): Message[] {
  if (results.length === 0) return messages
  let lastUserIndex = -1
  for (let i = messages.length - 1; i >= 0; i--) {
    if (messages[i]?.from === 'user') {
      lastUserIndex = i
      break
    }
  }
  if (lastUserIndex === -1) return messages

  const formattedResults = results
    .map(
      (item, index) =>
        `[${index + 1}] ${item.title}\nURL: ${item.url}${item.snippet ? `\nSnippet: ${item.snippet}` : ''}`
    )
    .join('\n\n')

  return messages.map((message, index) => {
    if (index !== lastUserIndex) return message
    const current = getCurrentVersion(message)
    const updatedContent = `${current.content}\n\n[Web Search Results (DuckDuckGo)]\n${formattedResults}`
    return {
      ...message,
      versions: message.versions.map((v, vIdx) =>
        vIdx === message.versions.length - 1
          ? { ...v, content: updatedContent }
          : v
      ),
    }
  })
}

/**
 * Build API request payload from messages and config
 */
export function buildChatCompletionPayload(
  messages: Message[],
  config: PlaygroundConfig,
  parameterEnabled: ParameterEnabled
): ChatCompletionRequest {
  // Filter and format valid messages
  const processedMessages = messages
    .filter(isValidMessage)
    .map(formatMessageForAPI)

  const payload: ChatCompletionRequest = {
    model: config.model,
    group: config.group,
    messages: processedMessages,
    stream: config.stream,
  }

  if (parameterEnabled.temperature) {
    payload.temperature = config.temperature
  }

  if (parameterEnabled.top_p) {
    payload.top_p = config.top_p
  }

  if (parameterEnabled.max_tokens) {
    payload.max_tokens = config.max_tokens
  }

  if (parameterEnabled.frequency_penalty) {
    payload.frequency_penalty = config.frequency_penalty
  }

  if (parameterEnabled.presence_penalty) {
    payload.presence_penalty = config.presence_penalty
  }

  if (parameterEnabled.seed && config.seed !== null) {
    payload.seed = config.seed
  }

  // 思考强度（spec 208）：仅在显式选择时随请求发送，交由网关按模型透传。
  if (config.reasoning_effort) {
    payload.reasoning_effort = config.reasoning_effort
  }

  return payload
}
