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
import { SendIcon, SquareIcon } from 'lucide-react'
import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'

import { PromptInputButton } from '@/components/ai-elements/prompt-input'
import type { GroupCategorySetting } from '@/lib/group-categories'

import { getInputControlState } from '../../lib'
import type {
  GroupOption,
  ModelOption,
  ParameterEnabled,
  PlaygroundConfig,
  PlaygroundMode,
} from '../../types'
import {
  PlaygroundMediaSettings,
  type PlaygroundMediaVoiceOption,
} from './playground-media-settings'
import { PlaygroundMobileSettingsSheet } from './playground-mobile-settings-sheet'
import { PlaygroundModeSelector } from './playground-mode-selector'
import { PlaygroundModelThinkingSelector } from './playground-model-thinking-selector'
import { PlaygroundVendorGroupSelector } from './playground-vendor-group-selector'

type PlaygroundInputControlsProps = {
  config: PlaygroundConfig
  disabled?: boolean
  groups: GroupOption[]
  groupValue: string
  groupCategories?: GroupCategorySetting
  hasMessages?: boolean
  hasAttachments?: boolean
  isGenerating?: boolean
  isModelLoading?: boolean
  models: ModelOption[]
  modelValue: string
  mode: PlaygroundMode
  modeVoices: PlaygroundMediaVoiceOption[]
  onClearMessages?: () => void
  onConfigChange: <K extends keyof PlaygroundConfig>(
    key: K,
    value: PlaygroundConfig[K]
  ) => void
  onGroupChange: (value: string) => void
  onModeChange: (value: PlaygroundMode) => void
  onModelChange: (value: string) => void
  /** 打开音频处理面板（仅 audio 模式显示入口）。 */
  onOpenAudioPanel?: () => void
  onParameterEnabledChange: (
    key: keyof ParameterEnabled,
    value: boolean
  ) => void
  onStop?: () => void
  parameterEnabled: ParameterEnabled
  text: string
  tools: ReactNode
}

export function PlaygroundInputControls({
  config,
  disabled,
  groups,
  groupValue,
  groupCategories,
  hasMessages = false,
  hasAttachments = false,
  isGenerating,
  isModelLoading = false,
  models,
  modelValue,
  mode,
  modeVoices,
  onClearMessages,
  onConfigChange,
  onGroupChange,
  onModeChange,
  onModelChange,
  onOpenAudioPanel,
  onParameterEnabledChange,
  onStop,
  parameterEnabled,
  text,
  tools,
}: PlaygroundInputControlsProps) {
  const { t } = useTranslation()
  const { canSubmit, isSelectorDisabled, shouldShowStop } =
    getInputControlState({
      disabled,
      groups,
      hasStopHandler: Boolean(onStop),
      hasAttachments,
      isGenerating,
      isModelLoading,
      models,
      text,
    })

  // 媒体模式下没有可用分组时，直接说明原因，而不是给一个空下拉。
  const showEmptyGroupsHint =
    mode !== 'chat' && groups.length === 0 && !isModelLoading

  const renderSelector = () => (
    <div className='flex min-w-0 items-center gap-1 sm:gap-1.5'>
      <PlaygroundVendorGroupSelector
        disabled={isSelectorDisabled}
        groupCategories={groupCategories}
        groups={groups}
        groupValue={groupValue}
        onGroupChange={onGroupChange}
      />
      <PlaygroundModelThinkingSelector
        config={config}
        disabled={isSelectorDisabled || !groupValue}
        models={models}
        modelValue={modelValue}
        onConfigChange={onConfigChange}
        onModelChange={onModelChange}
      />
    </div>
  )

  const renderSubmitButton = () =>
    shouldShowStop ? (
      <PromptInputButton
        className='border-destructive/25 bg-destructive/10 text-destructive hover:bg-destructive/15 font-medium'
        onClick={onStop}
        variant='secondary'
      >
        <SquareIcon className='fill-current' size={16} />
        <span className='hidden sm:inline'>{t('Stop')}</span>
        <span className='sr-only sm:hidden'>{t('Stop')}</span>
      </PromptInputButton>
    ) : (
      <PromptInputButton
        className='bg-primary text-primary-foreground hover:bg-primary/90 disabled:bg-muted disabled:text-muted-foreground h-7 px-2 font-medium shadow-sm sm:h-8 sm:px-3'
        disabled={!canSubmit}
        type='submit'
        variant='default'
      >
        <SendIcon size={16} />
        <span className='hidden sm:inline'>{t('Send')}</span>
        <span className='sr-only sm:hidden'>{t('Send')}</span>
      </PromptInputButton>
    )

  return (
    <div className='flex w-full flex-nowrap items-center gap-1 sm:flex-wrap sm:gap-2'>
      {/* spec 213：模式 + 分组/模型 + 媒体参数 + 设置 + 发送，手机端始终同一排 */}
      <PlaygroundModeSelector
        disabled={disabled}
        onChange={onModeChange}
        value={mode}
      />
      {showEmptyGroupsHint ? (
        <span
          className='text-muted-foreground hidden min-w-0 truncate text-xs sm:inline'
          title={t(
            'No group can generate this media type for your account. Ask the administrator to enable one.'
          )}
        >
          {t('No group available for this mode')}
        </span>
      ) : null}
      {/* 手机端分组/模型保持可见（图标形态），内置工具收进「设置」抽屉 */}
      <div
        className='flex min-w-0 items-center gap-1 sm:hidden'
        data-testid='playground-mobile-selectors'
      >
        {renderSelector()}
      </div>
      <div className='hidden sm:block'>{tools}</div>
      <PlaygroundMediaSettings
        config={config}
        disabled={disabled}
        mode={mode}
        onConfigChange={onConfigChange}
        onOpenAudioPanel={onOpenAudioPanel}
        voices={modeVoices}
      />
      <div className='ml-auto flex min-w-0 shrink-0 items-center justify-end gap-1 sm:gap-1.5'>
        <div
          className='hidden min-w-0 items-center gap-1.5 sm:flex'
          data-testid='playground-desktop-selectors'
        >
          {renderSelector()}
        </div>
        <div
          className='flex gap-1 sm:hidden'
          data-testid='playground-mobile-settings'
        >
          <PlaygroundMobileSettingsSheet
            section='parameters'
            config={config}
            disabled={disabled}
            hasMessages={hasMessages}
            onClearMessages={onClearMessages}
            onConfigChange={onConfigChange}
            onParameterEnabledChange={onParameterEnabledChange}
            parameterEnabled={parameterEnabled}
          />
          <PlaygroundMobileSettingsSheet
            section='tools'
            config={config}
            disabled={disabled}
            hasMessages={hasMessages}
            onClearMessages={onClearMessages}
            onConfigChange={onConfigChange}
            onParameterEnabledChange={onParameterEnabledChange}
            parameterEnabled={parameterEnabled}
          />
        </div>
        {renderSubmitButton()}
      </div>
    </div>
  )
}
