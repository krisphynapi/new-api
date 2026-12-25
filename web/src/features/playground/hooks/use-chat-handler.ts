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
import { t } from 'i18next'
import { useCallback, useEffect, useRef } from 'react'

import { handleServerError } from '@/lib/handle-server-error'
import { usePlaygroundStore } from '@/stores/playground-store'

import { sendChatCompletion } from '../api'
import { ERROR_MESSAGES } from '../constants'
import {
  applyStreamingChunk,
  buildChatCompletionPayload,
  updateAssistantMessageWithError,
  updateLastAssistantMessage,
  parseRequestErrorDetails,
  applyChatCompletionResponse,
  completeAssistantMessage,
  hasChatCompletionChoice,
  isAssistantMessagePending,
} from '../lib'
import type {
  ChatCompletionRequest,
  Message,
  PlaygroundConfig,
  ParameterEnabled,
} from '../types'
import { createPlaygroundStreamController } from './use-stream-request'

interface UseChatHandlerOptions {
  config: PlaygroundConfig
  parameterEnabled: ParameterEnabled
}

const KNOWN_ERROR_MESSAGES = new Set<string>(Object.values(ERROR_MESSAGES))
const STREAM_UPDATE_FLUSH_MS = 50

function mergePendingStreamChunk(
  currentChunk: string,
  nextChunk: string
): string {
  if (!currentChunk || !nextChunk.startsWith(currentChunk)) {
    return currentChunk + nextChunk
  }

  return nextChunk
}

function reportChatError(
  messages: Message[],
  error: string,
  errorCode?: string
): Message[] {
  let displayError = error
  if (KNOWN_ERROR_MESSAGES.has(error)) {
    displayError = t(error)
  } else if (error.endsWith(`: ${ERROR_MESSAGES.CONNECTION_CLOSED}`)) {
    displayError =
      error.slice(0, -ERROR_MESSAGES.CONNECTION_CLOSED.length) +
      t(ERROR_MESSAGES.CONNECTION_CLOSED)
  }

  handleServerError(new Error(displayError))
  return updateAssistantMessageWithError(
    messages,
    displayError,
    errorCode,
    t(ERROR_MESSAGES.API_REQUEST_ERROR)
  )
}

function completePendingMessage(messages: Message[]): Message[] {
  return updateLastAssistantMessage(messages, (message) =>
    isAssistantMessagePending(message)
      ? completeAssistantMessage(message)
      : message
  )
}

// Request callbacks belong to the conversation, never to a mounted React view.
function startStreamingChat(
  messages: Message[],
  payload: ChatCompletionRequest
): void {
  const controller = createPlaygroundStreamController()
  const pending = { content: '', reasoning: '' }
  let timer: number | undefined

  function drain(current: Message[]): Message[] {
    window.clearTimeout(timer)
    timer = undefined
    const { content, reasoning } = pending
    if (!content && !reasoning) return current

    pending.content = ''
    pending.reasoning = ''
    return updateLastAssistantMessage(current, (message) => {
      const updated = reasoning
        ? applyStreamingChunk(message, 'reasoning', reasoning)
        : message
      return content
        ? applyStreamingChunk(updated, 'content', content)
        : updated
    })
  }

  function flush(): void {
    usePlaygroundStore.getState().updateMessages(drain, stream)
  }

  function complete(): void {
    const session = usePlaygroundStore.getState()
    if (session.stream === stream) {
      session.finishStream(completePendingMessage(drain(session.messages)))
    }
  }

  const stream = {
    stop() {
      controller.stop()
      complete()
    },
    finishForLogout(currentMessages: Message[]) {
      controller.dispose()
      return completePendingMessage(drain(currentMessages))
    },
    dispose() {
      window.clearTimeout(timer)
      controller.dispose()
    },
  }

  usePlaygroundStore.getState().beginStream(messages, stream)
  void controller.send(payload, {
    onUpdate(type, chunk) {
      pending[type] = mergePendingStreamChunk(pending[type], chunk)
      timer ??= window.setTimeout(flush, STREAM_UPDATE_FLUSH_MS)
    },
    onComplete: complete,
    onError(error, code) {
      const session = usePlaygroundStore.getState()
      if (session.stream === stream) {
        session.finishStream(
          reportChatError(drain(session.messages), error, code)
        )
      }
    },
  })
}

export function useChatHandler({
  config,
  parameterEnabled,
}: UseChatHandlerOptions) {
  const isStreaming = usePlaygroundStore((state) => state.stream !== null)
  const isRequesting = usePlaygroundStore((state) => state.requestPending)
  const abortControllerRef = useRef<AbortController | null>(null)

  // The store owns non-streaming requests across route changes; only the page
  // component goes away. Explicit stop and logout still cancel the request.
  useEffect(
    () => () => {
      abortControllerRef.current = null
    },
    []
  )

  const sendChat = useCallback(
    async (messages: Message[]) => {
      const session = usePlaygroundStore.getState()
      // Claim the turn before awaiting headers or publishing a second pair.
      if (
        session.isLoadingMessages ||
        session.stream ||
        session.requestPending ||
        abortControllerRef.current
      ) {
        return
      }

      const payload = buildChatCompletionPayload(
        messages,
        config,
        parameterEnabled
      )
      if (config.stream) {
        startStreamingChat(messages, payload)
        return
      }

      const controller = new AbortController()
      abortControllerRef.current = controller
      session.updateMessages(messages)
      session.setRequestPending(true)

      try {
        const response = await sendChatCompletion(payload, controller.signal)
        if (controller.signal.aborted) return
        session.settleRequest((messages) =>
          !hasChatCompletionChoice(response)
            ? reportChatError(messages, ERROR_MESSAGES.API_REQUEST_ERROR)
            : updateLastAssistantMessage(
                messages,
                (message) =>
                  applyChatCompletionResponse(message, response) ?? message
              )
        )
      } catch (error: unknown) {
        if (controller.signal.aborted) return
        const { errorCode, errorMessage } = parseRequestErrorDetails(error)
        session.settleRequest((messages) =>
          reportChatError(messages, errorMessage, errorCode)
        )
      } finally {
        if (abortControllerRef.current === controller) {
          abortControllerRef.current = null
          session.setRequestPending(false)
        }
      }
    },
    [config, parameterEnabled]
  )

  const stopGeneration = useCallback(() => {
    const session = usePlaygroundStore.getState()
    if (session.stream) {
      session.stream.stop()
      return
    }
    abortControllerRef.current?.abort()
    abortControllerRef.current = null
    session.setRequestPending(false)
    session.updateMessages(completePendingMessage)
  }, [])

  return {
    sendChat,
    stopGeneration,
    isStreaming,
    isGenerating: isStreaming || isRequesting,
  }
}
