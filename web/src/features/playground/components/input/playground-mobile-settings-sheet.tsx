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
import {
  GlobeIcon,
  SlidersHorizontalIcon,
  Trash2Icon,
  WrenchIcon,
} from 'lucide-react'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { PromptInputButton } from '@/components/ai-elements/prompt-input'
import { ConfirmDialog } from '@/components/confirm-dialog'
import {
  Sheet,
  SheetContent,
  SheetHeader,
  SheetTitle,
  SheetTrigger,
} from '@/components/ui/sheet'
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from '@/components/ui/tooltip'

import {
  ATTACHMENT_ACTIONS,
  getAttachmentActionNotice,
  getSearchActionNotice,
} from '../../lib'
import type { ParameterEnabled, PlaygroundConfig } from '../../types'
import { PlaygroundParameterContent } from './playground-parameter-panel'

type PlaygroundMobileSettingsSheetProps = {
  /** 拆分成两个独立入口：参数设置 / 工具（spec 255）。 */
  section: 'parameters' | 'tools'
  config: PlaygroundConfig
  disabled?: boolean
  onConfigChange: <K extends keyof PlaygroundConfig>(
    key: K,
    value: PlaygroundConfig[K]
  ) => void
  onParameterEnabledChange: (
    key: keyof ParameterEnabled,
    value: boolean
  ) => void
  parameterEnabled: ParameterEnabled
  hasMessages?: boolean
  onClearMessages?: () => void
}

/**
 * 手机端收纳抽屉（spec 213 / 255）。
 *
 * 原来把「参数设置」与「工具」塞在同一个抽屉里，需要先点开再往下翻；
 * 现在拆成两个独立入口，各自一键直达：参数设置一栏、工具一栏。
 */
export function PlaygroundMobileSettingsSheet(
  props: PlaygroundMobileSettingsSheetProps
) {
  const { t } = useTranslation()
  const [clearConfirmOpen, setClearConfirmOpen] = useState(false)

  const handleClearMessages = () => {
    props.onClearMessages?.()
    setClearConfirmOpen(false)
    toast.success(t('Conversation cleared'))
  }

  const handleFileAction = (action: string) => {
    const notice = getAttachmentActionNotice(action)
    toast.info(t(notice.title), { description: notice.description })
  }

  const handleSearchAction = () => {
    const notice = getSearchActionNotice()
    toast.info(t(notice.title))
  }

  const isParameters = props.section === 'parameters'
  const canClear = props.hasMessages && Boolean(props.onClearMessages)
  const label = isParameters ? t('Parameter settings') : t('Tools')
  const trigger = (
    <PromptInputButton
      aria-label={label}
      className='text-muted-foreground hover:text-foreground hover:bg-muted/70 font-medium'
      disabled={props.disabled && (isParameters || !canClear)}
      variant='ghost'
    >
      {isParameters ? (
        <SlidersHorizontalIcon size={16} />
      ) : (
        <WrenchIcon size={16} />
      )}
    </PromptInputButton>
  )

  return (
    <Sheet>
      <Tooltip>
        <TooltipTrigger render={<SheetTrigger render={trigger} />} />
        <TooltipContent>
          <p>{label}</p>
        </TooltipContent>
      </Tooltip>
      <SheetContent
        className='max-h-[85vh] overflow-hidden rounded-t-xl'
        side='bottom'
      >
        <SheetHeader>
          <SheetTitle>{label}</SheetTitle>
        </SheetHeader>
        <div className='min-h-0 flex-1 overflow-y-auto px-4 pb-5'>
          {isParameters ? (
            <div className='mt-1'>
              <PlaygroundParameterContent
                config={props.config}
                disabled={props.disabled}
                embedded
                onConfigChange={props.onConfigChange}
                onParameterEnabledChange={props.onParameterEnabledChange}
                parameterEnabled={props.parameterEnabled}
              />
            </div>
          ) : (
            <div className='mt-1 grid gap-1'>
              {ATTACHMENT_ACTIONS.map(({ action, icon: Icon, label }) => (
                <button
                  className='hover:bg-accent flex min-w-0 items-center gap-2 rounded-md px-2.5 py-2 text-left text-[13px] transition-colors'
                  disabled={props.disabled}
                  key={action}
                  onClick={() => handleFileAction(action)}
                  type='button'
                >
                  <Icon className='text-muted-foreground size-4 shrink-0' />
                  <span className='truncate font-medium'>{t(label)}</span>
                </button>
              ))}
              <button
                className='hover:bg-accent flex min-w-0 items-center gap-2 rounded-md px-2.5 py-2 text-left text-[13px] transition-colors'
                disabled={props.disabled}
                onClick={handleSearchAction}
                type='button'
              >
                <GlobeIcon className='text-muted-foreground size-4 shrink-0' />
                <span className='truncate font-medium'>{t('Search')}</span>
              </button>
              <button
                className='text-destructive hover:bg-destructive/10 flex min-w-0 items-center gap-2 rounded-md px-2.5 py-2 text-left text-[13px] transition-colors disabled:opacity-50'
                disabled={!canClear}
                onClick={() => setClearConfirmOpen(true)}
                type='button'
              >
                <Trash2Icon className='size-4 shrink-0' />
                <span className='truncate font-medium'>
                  {t('Clear chat history')}
                </span>
              </button>
            </div>
          )}
        </div>
      </SheetContent>

      <ConfirmDialog
        destructive
        desc={t(
          'All playground messages saved in this browser will be removed. This cannot be undone.'
        )}
        confirmText={t('Clear')}
        handleConfirm={handleClearMessages}
        open={clearConfirmOpen}
        onOpenChange={setClearConfirmOpen}
        title={t('Clear chat history?')}
      />
    </Sheet>
  )
}
