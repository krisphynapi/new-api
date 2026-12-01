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
import { useCallback, useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'

import {
  generateImage,
  generateSpeech,
  getVideoTask,
  submitVideoTask,
} from '../api'
import {
  ERROR_MESSAGES,
  VIDEO_POLL_INTERVAL_MS,
  VIDEO_POLL_MAX_ATTEMPTS,
} from '../constants'
import {
  base64ToBlob,
  createMediaAssistantMessage,
  createMediaUserMessage,
  isVideoTaskReady,
  isVideoTaskTerminal,
  putMediaAsset,
} from '../lib'
import type {
  MediaKind,
  Message,
  MessageMedia,
  PlaygroundConfig,
} from '../types'

type MessageStateUpdater = (updater: (prev: Message[]) => Message[]) => void

type UseMediaGenerationOptions = {
  config: PlaygroundConfig
  onMessageUpdate: MessageStateUpdater
}

function getErrorText(error: unknown, fallback: string): string {
  if (error && typeof error === 'object') {
    const response = (
      error as { response?: { data?: { error?: { message?: string } } } }
    ).response
    const message = response?.data?.error?.message
    if (typeof message === 'string' && message.trim()) return message
  }
  if (error instanceof Error && error.message.trim()) return error.message
  return fallback
}

/**
 * 媒体直出生成（spec 208）：图像 / 语音 / 视频在游乐场里提示词直达结果。
 */
export function useMediaGeneration({
  config,
  onMessageUpdate,
}: UseMediaGenerationOptions) {
  const { t } = useTranslation()
  const [isGenerating, setIsGenerating] = useState(false)
  const generationRef = useRef(0)
  const pollTimerRef = useRef<number | null>(null)
  const abortControllerRef = useRef<AbortController | null>(null)

  const clearPollTimer = useCallback(() => {
    if (pollTimerRef.current !== null) {
      window.clearTimeout(pollTimerRef.current)
      pollTimerRef.current = null
    }
  }, [])

  useEffect(
    () => () => {
      generationRef.current += 1
      clearPollTimer()
      abortControllerRef.current?.abort()
      abortControllerRef.current = null
    },
    [clearPollTimer]
  )

  const patchMessage = useCallback(
    (key: string, patch: (message: Message) => Message) => {
      onMessageUpdate((prev) =>
        prev.map((message) => (message.key === key ? patch(message) : message))
      )
    },
    [onMessageUpdate]
  )

  const setMedia = useCallback(
    (key: string, media: MessageMedia, finishStatus?: Message['status']) => {
      patchMessage(key, (message) => {
        const completedAt =
          finishStatus && finishStatus !== 'loading'
            ? Date.now()
            : message.completedAt
        return {
          ...message,
          media,
          status: finishStatus ?? message.status,
          completedAt,
          durationMs:
            completedAt && message.startedAt
              ? completedAt - message.startedAt
              : message.durationMs,
        }
      })
    },
    [patchMessage]
  )

  const pollVideoTask = useCallback(
    (key: string, taskId: string, generation: number, seconds?: number) => {
      let attempts = 0
      const tick = async () => {
        if (generation !== generationRef.current) return
        attempts += 1
        try {
          const task = await getVideoTask(taskId)
          if (generation !== generationRef.current) return
          if (isVideoTaskReady(task.status) && task.url) {
            setMedia(
              key,
              { kind: 'video', status: 'ready', url: task.url, taskId },
              'complete'
            )
            setIsGenerating(false)
            return
          }
          if (isVideoTaskTerminal(task.status)) {
            setMedia(
              key,
              {
                kind: 'video',
                status: 'error',
                taskId,
                errorText: task.errorText ?? t(ERROR_MESSAGES.MEDIA_FAILED),
              },
              'error'
            )
            setIsGenerating(false)
            return
          }
          setMedia(key, {
            kind: 'video',
            status: 'pending',
            taskId,
            seconds,
            url: task.url,
          })
        } catch {
          // 单次轮询失败不终止任务，超过上限后按失败处理。
        }
        if (attempts >= VIDEO_POLL_MAX_ATTEMPTS) {
          if (generation !== generationRef.current) return
          setMedia(
            key,
            {
              kind: 'video',
              status: 'error',
              taskId,
              errorText: t(ERROR_MESSAGES.MEDIA_FAILED),
            },
            'error'
          )
          setIsGenerating(false)
          return
        }
        pollTimerRef.current = window.setTimeout(tick, VIDEO_POLL_INTERVAL_MS)
      }
      pollTimerRef.current = window.setTimeout(tick, VIDEO_POLL_INTERVAL_MS)
    },
    [setMedia, t]
  )

  const sendMedia = useCallback(
    async (prompt: string) => {
      const kind = config.mode as MediaKind
      const startedAt = Date.now()
      const userMessage = createMediaUserMessage(prompt, startedAt, kind)
      const assistantMessage = createMediaAssistantMessage(startedAt, {
        kind,
        status: 'pending',
        seconds: kind === 'video' ? config.videoSeconds : undefined,
      })
      onMessageUpdate((prev) => [...prev, userMessage, assistantMessage])

      const generation = generationRef.current + 1
      generationRef.current = generation
      clearPollTimer()
      abortControllerRef.current?.abort()
      const abortController = new AbortController()
      abortControllerRef.current = abortController
      setIsGenerating(true)
      const messageKey = assistantMessage.key

      try {
        if (kind === 'image') {
          // n > 1：一次请求回多张图，逐张落盘并整体渲染成一格网格。
          const results = await generateImage(
            {
              model: config.model,
              group: config.group,
              prompt,
              size: config.imageSize,
              n: config.imageCount,
            },
            abortController.signal
          )
          const frames: { url: string; assetKey?: string }[] = []
          for (let i = 0; i < results.length; i += 1) {
            const item = results[i]
            const key = results.length > 1 ? `${messageKey}-${i}` : messageKey
            if (item.b64Json) {
              // 二进制落 IndexedDB，刷新/切页面后按 assetKey 还原。
              const blob = base64ToBlob(item.b64Json, 'image/png')
              const saved = await putMediaAsset(key, blob)
              frames.push({
                url: URL.createObjectURL(blob),
                ...(saved ? { assetKey: key } : {}),
              })
            } else if (item.url) {
              frames.push({ url: item.url })
            }
          }
          if (frames.length === 0) {
            throw new Error(t(ERROR_MESSAGES.MEDIA_FAILED))
          }
          setMedia(
            messageKey,
            {
              kind: 'image',
              status: 'ready',
              url: frames[0].url,
              ...(frames.length > 1
                ? {
                    urls: frames.map((f) => f.url),
                    ...(frames.some((f) => f.assetKey)
                      ? {
                          assetKeys: frames
                            .map((f) => f.assetKey)
                            .filter((k): k is string => Boolean(k)),
                        }
                      : {}),
                  }
                : frames[0].assetKey
                  ? { assetKey: frames[0].assetKey }
                  : {}),
            },
            'complete'
          )
        } else if (kind === 'audio') {
          const blob = await generateSpeech(
            {
              model: config.model,
              group: config.group,
              input: prompt,
              voice: config.voice,
            },
            abortController.signal
          )
          const saved = await putMediaAsset(messageKey, blob)
          setMedia(
            messageKey,
            {
              kind: 'audio',
              status: 'ready',
              url: URL.createObjectURL(blob),
              ...(saved ? { assetKey: messageKey } : {}),
            },
            'complete'
          )
        } else {
          const task = await submitVideoTask(
            {
              model: config.model,
              group: config.group,
              prompt,
              seconds: String(config.videoSeconds),
            },
            abortController.signal
          )
          setMedia(messageKey, {
            kind: 'video',
            status: 'pending',
            taskId: task.id,
            seconds: config.videoSeconds,
          })
          if (isVideoTaskReady(task.status) && task.url) {
            setMedia(
              messageKey,
              {
                kind: 'video',
                status: 'ready',
                url: task.url,
                taskId: task.id,
              },
              'complete'
            )
            setIsGenerating(false)
            return
          }
          pollVideoTask(messageKey, task.id, generation, config.videoSeconds)
          return
        }
        if (generation === generationRef.current) {
          setIsGenerating(false)
          abortControllerRef.current = null
        }
      } catch (error: unknown) {
        if (
          abortController.signal.aborted ||
          generation !== generationRef.current
        ) {
          return
        }
        setMedia(
          messageKey,
          {
            kind,
            status: 'error',
            errorText: getErrorText(error, t(ERROR_MESSAGES.MEDIA_FAILED)),
          },
          'error'
        )
        setIsGenerating(false)
        abortControllerRef.current = null
      }
    },
    [config, onMessageUpdate, clearPollTimer, setMedia, pollVideoTask, t]
  )

  const stopMedia = useCallback(() => {
    generationRef.current += 1
    clearPollTimer()
    abortControllerRef.current?.abort()
    abortControllerRef.current = null
    setIsGenerating(false)
  }, [clearPollTimer])

  return {
    sendMedia,
    stopMedia,
    isMediaGenerating: isGenerating,
  }
}
