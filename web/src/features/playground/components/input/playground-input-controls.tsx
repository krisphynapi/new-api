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
import { useEffect, useMemo, useRef, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'

import { PromptInputButton } from '@/components/ai-elements/prompt-input'
import { GroupSelector, ModelSelector } from '@/components/model-group-selector'
import { CategorySelector } from '@/components/model-group-selector/group-category-selector'
import type { GroupCategorySetting } from '@/lib/group-categories'
import {
  buildGroupCategorySections,
  UNCATEGORIZED_SECTION_ID,
} from '@/lib/group-category-sections'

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

  const sections = useMemo(
    () =>
      buildGroupCategorySections(
        groups.map((group) => group.value),
        groupCategories,
        t('Uncategorized')
      ),
    [groupCategories, groups, t]
  )
  // Only show the vendor step when at least one group is assigned to a real
  // category; otherwise keep the original flat group → model behavior.
  const showCategories = useMemo(
    () => sections.some((section) => section.id !== UNCATEGORIZED_SECTION_ID),
    [sections]
  )
  const activeSection = useMemo(
    () =>
      sections.find((section) => section.groups.includes(groupValue)) ??
      sections[0],
    [groupValue, sections]
  )
  const visibleGroups = useMemo(() => {
    if (!showCategories || !activeSection) return groups
    return activeSection.groups
      .map((group) => groups.find((option) => option.value === group))
      .filter((option): option is GroupOption => Boolean(option))
  }, [activeSection, groups, showCategories])

  const lastGroupByCategory = useRef<Record<string, string>>({})
  useEffect(() => {
    if (activeSection?.groups.includes(groupValue)) {
      lastGroupByCategory.current[activeSection.id] = groupValue
    }
  }, [activeSection, groupValue])

  const handleCategoryChange = (categoryId: string) => {
    const section = sections.find((item) => item.id === categoryId)
    if (!section) return
    const remembered = lastGroupByCategory.current[categoryId]
    const nextGroup =
      remembered && section.groups.includes(remembered)
        ? remembered
        : section.groups[0]
    if (nextGroup && nextGroup !== groupValue) {
      onGroupChange(nextGroup)
    }
  }

  // 媒体模式下没有可用分组时，直接说明原因，而不是给一个空下拉。
  const showEmptyGroupsHint =
    mode !== 'chat' && groups.length === 0 && !isModelLoading

  // spec 193：供应商/分类 + 分组 + 模型三个独立选择栏；spec 208：与工具行并排一行。
  const renderSelector = () => (
    <div className='flex min-w-0 items-center gap-1 sm:gap-1.5'>
      {showCategories && activeSection ? (
        <CategorySelector
          selectedCategory={activeSection.id}
          sections={sections}
          onCategoryChange={handleCategoryChange}
          disabled={isSelectorDisabled}
        />
      ) : null}
      <GroupSelector
        selectedGroup={groupValue}
        groups={visibleGroups}
        onGroupChange={onGroupChange}
        disabled={isSelectorDisabled}
      />
      <ModelSelector
        selectedModel={modelValue}
        models={models}
        onModelChange={onModelChange}
        disabled={isSelectorDisabled || !groupValue}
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
