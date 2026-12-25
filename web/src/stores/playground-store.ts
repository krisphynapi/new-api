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
import { create } from 'zustand'

import { startMediaRequest } from '@/features/playground/hooks/media-request'
import {
  applyMessageStateUpdate,
  clearMediaAssets,
  getInitialMessages,
  getMediaAsset,
  saveMessages,
  type MessageStateUpdater,
} from '@/features/playground/lib'
import type { Message, PlaygroundConfig } from '@/features/playground/types'

import { useAuthStore } from './auth-store'

const MESSAGE_SAVE_DEBOUNCE_MS = 500

// Media and chat both own background work here, outside any single route view.
type ActiveStream = {
  stop: () => void
  dispose: () => void
  finishForLogout: (messages: Message[]) => Message[]
}

interface PlaygroundStore {
  messages: Message[]
  isLoadingMessages: boolean
  stream: ActiveStream | null
  requestPending: boolean
  mediaBusy: boolean
  attach: () => () => void
  updateMessages: (updater: MessageStateUpdater, owner?: ActiveStream) => void
  beginStream: (messages: Message[], stream: ActiveStream) => void
  finishStream: (messages: Message[]) => void
  clearMessages: () => void
  settleRequest: (update: (messages: Message[]) => Message[]) => void
  setRequestPending: (pending: boolean) => void
  sendMedia: (prompt: string, config: PlaygroundConfig) => void
  stopMedia: () => void
}

// The page can detach while the conversation still owns a running request.
// Loading storage again would finalize the in-flight assistant message.
export const usePlaygroundStore = create<PlaygroundStore>((set, get) => {
  let views = 0
  let saveTimer: number | undefined
  let mediaSession: ReturnType<typeof startMediaRequest> | null = null
  const objectUrls = new Set<string>()

  function persist(): void {
    window.clearTimeout(saveTimer)
    saveTimer = undefined
    saveMessages(get().messages)
  }

  function releaseAssets(): void {
    for (const url of objectUrls) URL.revokeObjectURL(url)
    objectUrls.clear()
  }

  function reset(previousUserId?: number): void {
    const current = get()
    window.clearTimeout(saveTimer)
    saveTimer = undefined
    if (current.stream && previousUserId != null) {
      saveMessages(
        current.stream.finishForLogout(current.messages),
        previousUserId
      )
    } else {
      current.stream?.dispose()
    }
    mediaSession?.stop()
    mediaSession = null
    releaseAssets()
    set({
      messages: [],
      isLoadingMessages: true,
      stream: null,
      requestPending: false,
      mediaBusy: false,
    })
  }

  // This subscription also runs when the playground route is not mounted.
  useAuthStore.subscribe((current, previous) => {
    if (current.auth.user?.id !== previous.auth.user?.id) {
      reset(previous.auth.user?.id)
    }
  })

  return {
    messages: [],
    isLoadingMessages: true,
    stream: null,
    requestPending: false,
    mediaBusy: false,
    attach() {
      views++
      const loadAssets = (messages: Message[]) => {
        for (const message of messages) {
          const media = message.media
          if (!media?.assetKey || media.url) continue
          void getMediaAsset(media.assetKey).then((blob) => {
            const current = get().messages
            const index = current.findIndex((item) => item.media === media)
            if (!blob || index === -1) return
            const url = URL.createObjectURL(blob)
            objectUrls.add(url)
            const restored = [...current]
            restored[index] = { ...current[index], media: { ...media, url } }
            set({ messages: restored })
          })
        }
      }
      if (get().isLoadingMessages) {
        const messages = getInitialMessages()
        set({ messages, isLoadingMessages: false })
        loadAssets(messages)
      } else if (
        views === 1 &&
        (get().stream || get().requestPending || get().mediaBusy)
      ) {
        loadAssets(get().messages)
      }

      return () => {
        views--
        if (views > 0) return
        if (get().stream || get().requestPending || get().mediaBusy) return
        if (saveTimer !== undefined) persist()
        reset()
      }
    },
    updateMessages(updater, owner) {
      const current = get()
      // A stale edit or media callback must not replace the streaming turn.
      if (
        current.isLoadingMessages ||
        current.stream !== (owner ?? null) ||
        (current.stream === null && current.requestPending)
      ) {
        return
      }
      const messages = applyMessageStateUpdate(current.messages, updater)
      if (messages === current.messages) return
      set({ messages })
      window.clearTimeout(saveTimer)
      saveTimer = window.setTimeout(persist, MESSAGE_SAVE_DEBOUNCE_MS)
    },
    beginStream(messages, stream) {
      set({ messages, stream, requestPending: false })
      persist()
    },
    finishStream(messages) {
      set({ messages, stream: null })
      persist()
    },
    setRequestPending(pending) {
      set({ requestPending: pending })
    },
    settleRequest(update) {
      const current = get()
      if (current.stream !== null || !current.requestPending) return
      const messages = update(current.messages)
      set({ messages, requestPending: false })
      window.clearTimeout(saveTimer)
      saveTimer = window.setTimeout(persist, MESSAGE_SAVE_DEBOUNCE_MS)
    },
    sendMedia(prompt, config) {
      if (get().mediaBusy || get().stream) return
      mediaSession = startMediaRequest(
        prompt,
        config,
        (updater) => get().updateMessages(updater),
        (busy) => set({ mediaBusy: busy })
      )
    },
    stopMedia() {
      mediaSession?.stop()
      mediaSession = null
      set({ mediaBusy: false })
    },
    clearMessages() {
      get().stream?.dispose()
      mediaSession?.stop()
      mediaSession = null
      releaseAssets()
      set({
        messages: [],
        stream: null,
        requestPending: false,
        mediaBusy: false,
      })
      persist()
      void clearMediaAssets()
    },
  }
})
