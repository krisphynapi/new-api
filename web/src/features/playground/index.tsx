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
import { useQuery } from '@tanstack/react-query'
import { useEffect, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import {
  PromptInputProvider,
  usePromptInputController,
} from '@/components/ai-elements/prompt-input'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import {
  getGroupMediaModels,
  getGroupVoices,
  getMediaGroups,
} from '@/features/image-generator/api'
import { AudioProcessingPanel } from '@/features/image-generator/audio'
import { useAuthStore } from '@/stores/auth-store'

import { PlaygroundChat } from './components/chat/playground-chat'
import { PlaygroundInput } from './components/input/playground-input'
import {
  useChatHandler,
  useMediaGeneration,
  usePlaygroundConversation,
  usePlaygroundOptions,
  usePlaygroundState,
} from './hooks'
import type { GroupOption, ModelOption, PlaygroundAttachment } from './types'

export function Playground() {
  const userId = useAuthStore((state) => state.auth.user?.id)
  return (
    <PromptInputProvider key={userId}>
      <PlaygroundSession />
    </PromptInputProvider>
  )
}

function PlaygroundSession() {
  const { t } = useTranslation()
  const { attachments } = usePromptInputController()
  const {
    config,
    parameterEnabled,
    messages,
    isLoadingMessages,
    models,
    groups,
    updateMessages,
    setModels,
    setGroups,
    updateConfig,
    updateParameterEnabled,
    clearMessages,
  } = usePlaygroundState()

  const { sendChat, stopGeneration, isGenerating, isStreaming } =
    useChatHandler({
      config,
      parameterEnabled,
    })

  const { sendMedia, stopMedia, isMediaGenerating } = useMediaGeneration({
    config,
    onMessageUpdate: updateMessages,
  })

  const {
    editingMessageKey,
    handleSendMessage,
    handleRegenerateMessage,
    handleEditMessage,
    handleEditOpenChange,
    applyEdit,
    handleDeleteMessage,
  } = usePlaygroundConversation({
    messages,
    updateMessages,
    sendChat,
  })

  const handleClearMessages = () => {
    handleEditOpenChange(false)
    attachments.clear()
    clearMessages()
  }

  const { isLoadingModels, groupCategories } = usePlaygroundOptions({
    enabled: config.mode === 'chat',
    currentGroup: config.group,
    currentModel: config.model,
    setGroups,
    setModels,
    updateConfig,
  })

  // spec 208：媒体模式下分组/模型切换为打了媒体标签的列表（图像/音频/视频）。
  const mode = config.mode
  const mediaType =
    mode === 'image' || mode === 'audio' || mode === 'video' ? mode : null
  const isMediaMode = mediaType !== null
  const [mediaGroups, setMediaGroups] = useState<GroupOption[]>([])
  const [mediaModels, setMediaModels] = useState<ModelOption[]>([])
  const [mediaVoiceOptions, setMediaVoiceOptions] = useState<
    { id: string; name?: string }[]
  >([])
  // 音频处理面板（异步任务）以弹窗形式嵌进游乐场，保留独立页的全部能力。
  const [audioPanelOpen, setAudioPanelOpen] = useState(false)

  const {
    data: mediaGroupsData,
    isError: isMediaGroupsError,
    error: mediaGroupsError,
  } = useQuery({
    enabled: mediaType !== null,
    queryFn: async () => await getMediaGroups(mediaType ?? 'image'),
    queryKey: ['playground-media-groups', mediaType],
    staleTime: 60_000,
    retry: false,
  })

  // 媒体分组/模型加载失败或为空时给出明确提示，避免下拉空白让人无从下手。
  useEffect(() => {
    if (mediaType === null || !isMediaGroupsError) return
    toast.error(
      mediaGroupsError instanceof Error
        ? mediaGroupsError.message
        : t('Failed to load playground groups')
    )
  }, [isMediaGroupsError, mediaGroupsError, mediaType, t])

  useEffect(() => {
    if (mediaType === null) return
    const list = (mediaGroupsData ?? []).map((group) => ({
      label: group,
      value: group,
      ratio: 0,
    }))
    setMediaGroups(list)
    if (list.length > 0 && !list.some((item) => item.value === config.group)) {
      updateConfig('group', list[0].value)
    }
  }, [mediaType, mediaGroupsData, config.group, updateConfig])

  useEffect(() => {
    if (mediaType === null || !config.group) {
      setMediaModels([])
      return
    }
    let cancelled = false
    getGroupMediaModels(config.group, mediaType)
      .then((list) => {
        if (cancelled) return
        setMediaModels(list)
        if (
          list.length > 0 &&
          !list.some((item) => item.value === config.model)
        ) {
          updateConfig('model', list[0].value)
        }
      })
      .catch(() => {
        if (cancelled) return
        setMediaModels([])
      })
    return () => {
      cancelled = true
    }
  }, [mediaType, config.group, config.model, updateConfig])

  useEffect(() => {
    if (mode !== 'audio' || !config.group || !config.model) {
      setMediaVoiceOptions([])
      return
    }
    let cancelled = false
    getGroupVoices(config.group, config.model)
      .then((list) => {
        if (cancelled) return
        setMediaVoiceOptions(
          list.map((voice) => ({ id: voice.id, name: voice.name }))
        )
      })
      .catch(() => {
        if (cancelled) return
        setMediaVoiceOptions([])
      })
    return () => {
      cancelled = true
    }
  }, [mode, config.group, config.model])

  const activeGroups = useMemo(
    () => (isMediaMode ? mediaGroups : groups),
    [isMediaMode, mediaGroups, groups]
  )
  const activeModels = useMemo(
    () => (isMediaMode ? mediaModels : models),
    [isMediaMode, mediaModels, models]
  )

  const handleStop = () => {
    stopGeneration()
    stopMedia()
  }

  const handleSubmit = (
    text: string,
    attachments: PlaygroundAttachment[] = []
  ) => {
    if (isMediaMode) {
      void sendMedia(text)
      return
    }
    handleSendMessage(text, attachments)
  }

  return (
    <div className='relative flex size-full min-h-0 flex-col overflow-hidden'>
      {/* Full-width scroll container: scrolling works even over side whitespace */}
      <div className='flex min-h-0 flex-1 flex-col overflow-hidden'>
        <PlaygroundChat
          messages={messages}
          isLoadingMessages={isLoadingMessages}
          onRegenerateMessage={handleRegenerateMessage}
          onEditMessage={handleEditMessage}
          onDeleteMessage={handleDeleteMessage}
          onSelectPrompt={handleSubmit}
          showChallenges={mode === 'chat'}
          isGenerating={isGenerating || isMediaGenerating}
          editingKey={editingMessageKey}
          onCancelEdit={handleEditOpenChange}
          onSaveEdit={(newContent) => applyEdit(newContent, false)}
          onSaveEditAndSubmit={(newContent) => applyEdit(newContent, true)}
        />
      </div>

      {/* Input area: center content and constrain to the same container width */}
      <div className='mx-auto w-full max-w-4xl'>
        <PlaygroundInput
          config={config}
          disabled={isLoadingMessages || isGenerating || isMediaGenerating}
          groups={activeGroups}
          groupValue={config.group}
          groupCategories={groupCategories}
          isGenerating={isGenerating || isMediaGenerating}
          isModelLoading={isLoadingModels}
          modelValue={config.model}
          models={activeModels}
          modeVoices={mediaVoiceOptions}
          onGroupChange={(value) => updateConfig('group', value)}
          onConfigChange={updateConfig}
          onClearMessages={
            isMediaGenerating || (isGenerating && !isStreaming)
              ? undefined
              : handleClearMessages
          }
          onModeChange={(value) => updateConfig('mode', value)}
          onModelChange={(value) => updateConfig('model', value)}
          onOpenAudioPanel={
            mode === 'audio' ? () => setAudioPanelOpen(true) : undefined
          }
          onParameterEnabledChange={updateParameterEnabled}
          onStop={handleStop}
          onSubmit={handleSubmit}
          parameterEnabled={parameterEnabled}
          hasMessages={messages.length > 0}
        />
      </div>

      {/* 音频处理（异步任务）：格式 / 音色 / 历史记录 / 下载，全部复用独立页能力 */}
      <Dialog onOpenChange={setAudioPanelOpen} open={audioPanelOpen}>
        <DialogContent className='max-h-[85vh] max-w-2xl overflow-y-auto'>
          <DialogHeader>
            <DialogTitle>{t('Audio processing')}</DialogTitle>
            <DialogDescription>
              {t(
                'Create audio tasks with the selected group, model, voice and format. Tasks keep running on the server after you close this panel.'
              )}
            </DialogDescription>
          </DialogHeader>
          <AudioProcessingPanel />
        </DialogContent>
      </Dialog>
    </div>
  )
}
