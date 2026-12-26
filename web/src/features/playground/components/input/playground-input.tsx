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
import { useTranslation } from 'react-i18next'

import {
  PromptInput,
  PromptInputAttachment,
  PromptInputAttachments,
  PromptInputFooter,
  PromptInputTextarea,
  usePromptInputController,
  type PromptInputMessage,
} from '@/components/ai-elements/prompt-input'
import type { GroupCategorySetting } from '@/lib/group-categories'

import { getSubmittableInputText } from '../../lib'
import type {
  ModelOption,
  GroupOption,
  ParameterEnabled,
  PlaygroundConfig,
  PlaygroundMode,
  PlaygroundAttachment,
} from '../../types'
import { PlaygroundInputControls } from './playground-input-controls'
import { PlaygroundInputTools } from './playground-input-tools'
import type { PlaygroundMediaVoiceOption } from './playground-media-settings'

interface PlaygroundInputProps {
  config: PlaygroundConfig
  onSubmit: (text: string, attachments: PlaygroundAttachment[]) => void
  onStop?: () => void
  disabled?: boolean
  isGenerating?: boolean
  models: ModelOption[]
  modelValue: string
  onModelChange: (value: string) => void
  isModelLoading?: boolean
  groups: GroupOption[]
  groupValue: string
  groupCategories?: GroupCategorySetting
  onGroupChange: (value: string) => void
  hasMessages?: boolean
  modeVoices: PlaygroundMediaVoiceOption[]
  onConfigChange: <K extends keyof PlaygroundConfig>(
    key: K,
    value: PlaygroundConfig[K]
  ) => void
  onClearMessages?: () => void
  onModeChange: (value: PlaygroundMode) => void
  /** 打开音频处理面板（audio 模式显示入口）。 */
  onOpenAudioPanel?: () => void
  onParameterEnabledChange: (
    key: keyof ParameterEnabled,
    value: boolean
  ) => void
  parameterEnabled: ParameterEnabled
}

function getModePlaceholder(
  mode: PlaygroundMode,
  t: (key: string) => string
): string {
  if (mode === 'image') return t('Describe the image to generate')
  if (mode === 'audio') return t('Enter the text to speak')
  if (mode === 'video') return t('Describe the video to generate')
  return t('Ask anything')
}

export function PlaygroundInput({
  config,
  onSubmit,
  onStop,
  disabled,
  isGenerating,
  models,
  modelValue,
  onModelChange,
  isModelLoading = false,
  groups,
  groupValue,
  groupCategories,
  onGroupChange,
  hasMessages = false,
  modeVoices,
  onConfigChange,
  onClearMessages,
  onModeChange,
  onOpenAudioPanel,
  onParameterEnabledChange,
  parameterEnabled,
}: PlaygroundInputProps) {
  const { t } = useTranslation()
  const { textInput, attachments } = usePromptInputController()

  const handleSubmit = (message: PromptInputMessage) => {
    const submittableText = getSubmittableInputText(message, disabled) ?? ''
    const files = message.files ?? []

    if (!submittableText.trim() && files.length === 0) return
    onSubmit(
      submittableText,
      files.map((file) => ({
        filename: file.filename,
        mediaType: file.mediaType,
        size: file.size,
        url: file.url,
      }))
    )
  }

  return (
    <div className='grid shrink-0 gap-4 px-1 md:pb-4'>
      <PromptInput
        className='relative'
        groupClassName='bg-card dark:bg-card border-foreground/40 shadow-[0_18px_60px_-32px_rgba(0,0,0,0.28)] ring-1 ring-foreground/10 rounded-xl overflow-hidden transition-all duration-200 focus-within:border-primary/60 focus-within:ring-primary/25 focus-within:shadow-[0_22px_70px_-34px_rgba(0,0,0,0.35)]'
        onSubmit={handleSubmit}
        multiple
      >
        <div className='flex flex-wrap gap-2 px-4 pt-3'>
          <PromptInputAttachments>
            {(file) => <PromptInputAttachment data={file} />}
          </PromptInputAttachments>
        </div>
        <PromptInputTextarea
          autoComplete='off'
          autoCorrect='off'
          autoCapitalize='off'
          spellCheck={false}
          className='text-foreground placeholder:text-muted-foreground min-h-20 px-5 pt-4 pb-3 leading-7 placeholder:opacity-100 md:min-h-24 md:text-base'
          disabled={disabled}
          placeholder={getModePlaceholder(config.mode, t)}
        />

        <PromptInputFooter className='border-border/70 bg-muted/40 dark:bg-muted/25 border-t px-3 py-2.5'>
          <PlaygroundInputControls
            config={config}
            disabled={disabled}
            groups={groups}
            groupValue={groupValue}
            groupCategories={groupCategories}
            hasMessages={hasMessages}
            hasAttachments={attachments.files.length > 0}
            isGenerating={isGenerating}
            isModelLoading={isModelLoading}
            mode={config.mode}
            modeVoices={modeVoices}
            models={models}
            modelValue={modelValue}
            onClearMessages={onClearMessages}
            onConfigChange={onConfigChange}
            onGroupChange={onGroupChange}
            onModeChange={onModeChange}
            onOpenAudioPanel={onOpenAudioPanel}
            onModelChange={onModelChange}
            onParameterEnabledChange={onParameterEnabledChange}
            onStop={onStop}
            parameterEnabled={parameterEnabled}
            text={textInput.value}
            tools={
              <PlaygroundInputTools
                config={config}
                disabled={disabled}
                hasMessages={hasMessages}
                onConfigChange={onConfigChange}
                onClearMessages={onClearMessages}
                onParameterEnabledChange={onParameterEnabledChange}
                parameterEnabled={parameterEnabled}
              />
            }
          />
        </PromptInputFooter>
      </PromptInput>
    </div>
  )
}
