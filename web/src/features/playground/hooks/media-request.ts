import { t } from 'i18next'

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

type MediaUpdate = (updater: (messages: Message[]) => Message[]) => void

function getErrorText(error: unknown, fallback: string): string {
  if (error && typeof error === 'object') {
    const message = (
      error as { response?: { data?: { error?: { message?: string } } } }
    ).response?.data?.error?.message
    if (typeof message === 'string' && message.trim()) return message
  }
  if (error instanceof Error && error.message.trim()) return error.message
  return fallback
}

export function startMediaRequest(
  prompt: string,
  config: PlaygroundConfig,
  update: MediaUpdate,
  onBusy: (busy: boolean) => void
) {
  const kind = config.mode as MediaKind
  const start = Date.now()
  const user = createMediaUserMessage(prompt, start, kind)
  const assistant = createMediaAssistantMessage(start, {
    kind,
    status: 'pending',
    seconds: kind === 'video' ? config.videoSeconds : undefined,
  })
  const key = assistant.key
  update((prev) => [...prev, user, assistant])
  const controller = new AbortController()
  let active = true
  let timer: number | undefined

  const stop = () => {
    if (!active) return
    active = false
    controller.abort()
    window.clearTimeout(timer)
    onBusy(false)
  }
  const settle = (media: MessageMedia, status: Message['status']) => {
    if (!active) return
    active = false
    onBusy(false)
    const finishedAt = Date.now()
    update((messages) =>
      messages.map((message) =>
        message.key === key
          ? {
              ...message,
              media,
              status,
              completedAt: finishedAt,
              durationMs: message.startedAt
                ? finishedAt - message.startedAt
                : message.durationMs,
            }
          : message
      )
    )
  }
  const fail = (error: unknown) =>
    settle(
      {
        kind,
        status: 'error',
        errorText: getErrorText(error, t(ERROR_MESSAGES.MEDIA_FAILED)),
      },
      'error'
    )
  const pending = (media: MessageMedia) =>
    update((messages) =>
      messages.map((message) =>
        message.key === key ? { ...message, media } : message
      )
    )

  const poll = async (taskId: string, attempts: number) => {
    if (!active) return
    try {
      const task = await getVideoTask(taskId)
      if (!active) return
      if (isVideoTaskReady(task.status) && task.url) {
        settle(
          { kind: 'video', status: 'ready', url: task.url, taskId },
          'complete'
        )
        return
      }
      if (isVideoTaskTerminal(task.status)) {
        fail(task.errorText ?? t(ERROR_MESSAGES.MEDIA_FAILED))
        return
      }
      pending({
        kind: 'video',
        status: 'pending',
        taskId,
        seconds: config.videoSeconds,
        url: task.url,
      })
    } catch {
      /* transient failures keep polling */
    }
    if (!active) return
    if (attempts >= VIDEO_POLL_MAX_ATTEMPTS) {
      fail(t(ERROR_MESSAGES.MEDIA_FAILED))
      return
    }
    timer = window.setTimeout(
      () => void poll(taskId, attempts + 1),
      VIDEO_POLL_INTERVAL_MS
    )
  }

  const run = async () => {
    try {
      if (kind === 'image') {
        const results = await generateImage(
          {
            model: config.model,
            group: config.group,
            prompt,
            size: config.imageSize,
            n: config.imageCount,
          },
          controller.signal
        )
        const frames: { url: string; assetKey?: string }[] = []
        for (const [i, item] of results.entries()) {
          const asset = results.length > 1 ? `${key}-${i}` : key
          if (item.b64Json) {
            const blob = base64ToBlob(item.b64Json, 'image/png')
            const saved = await putMediaAsset(asset, blob)
            if (!active) return
            frames.push({
              url: URL.createObjectURL(blob),
              ...(saved ? { assetKey: asset } : {}),
            })
          } else if (item.url) frames.push({ url: item.url })
        }
        if (!frames.length) throw new Error(t(ERROR_MESSAGES.MEDIA_FAILED))
        const assetKeys = frames.flatMap((f) =>
          f.assetKey ? [f.assetKey] : []
        )
        let ready: MessageMedia = {
          kind: 'image',
          status: 'ready',
          url: frames[0].url,
        }
        if (frames.length > 1) {
          ready = {
            ...ready,
            urls: frames.map((f) => f.url),
            ...(assetKeys.length ? { assetKeys } : {}),
          }
        } else if (frames[0].assetKey) {
          ready = { ...ready, assetKey: frames[0].assetKey }
        }
        settle(ready, 'complete')
      } else if (kind === 'audio') {
        const blob = await generateSpeech(
          {
            model: config.model,
            group: config.group,
            input: prompt,
            voice: config.voice,
          },
          controller.signal
        )
        const saved = await putMediaAsset(key, blob)
        if (!active) return
        settle(
          {
            kind: 'audio',
            status: 'ready',
            url: URL.createObjectURL(blob),
            ...(saved ? { assetKey: key } : {}),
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
          controller.signal
        )
        if (!active) return
        if (isVideoTaskReady(task.status) && task.url) {
          settle(
            { kind: 'video', status: 'ready', url: task.url, taskId: task.id },
            'complete'
          )
          return
        }
        pending({
          kind: 'video',
          status: 'pending',
          taskId: task.id,
          seconds: config.videoSeconds,
        })
        timer = window.setTimeout(
          () => void poll(task.id, 1),
          VIDEO_POLL_INTERVAL_MS
        )
      }
    } catch (error: unknown) {
      if (!controller.signal.aborted) fail(error)
    }
  }
  onBusy(true)
  void run()
  return {
    stop,
    dispose: stop,
    finishForLogout: (messages: Message[]) => {
      stop()
      return messages
    },
  }
}
