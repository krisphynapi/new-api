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
  AudioLinesIcon,
  ClapperboardIcon,
  ImageIcon,
  MessageSquareIcon,
} from 'lucide-react'
import { useTranslation } from 'react-i18next'

import { PromptInputButton } from '@/components/ai-elements/prompt-input'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from '@/components/ui/tooltip'
import { cn } from '@/lib/utils'

import type { PlaygroundMode } from '../../types'

const MODE_META: Record<
  PlaygroundMode,
  { icon: typeof MessageSquareIcon; labelKey: string }
> = {
  chat: { icon: MessageSquareIcon, labelKey: 'Chat' },
  image: { icon: ImageIcon, labelKey: 'Image' },
  audio: { icon: AudioLinesIcon, labelKey: 'Audio' },
  video: { icon: ClapperboardIcon, labelKey: 'Video' },
}

type PlaygroundModeSelectorProps = {
  disabled?: boolean
  value: PlaygroundMode
  onChange: (value: PlaygroundMode) => void
}

/**
 * 游乐场模式切换（spec 208）：聊天 / 图像 / 音频 / 视频。
 */
export function PlaygroundModeSelector({
  disabled,
  value,
  onChange,
}: PlaygroundModeSelectorProps) {
  const { t } = useTranslation()
  const activeMeta = MODE_META[value]
  const ActiveIcon = activeMeta.icon

  return (
    <DropdownMenu>
      <Tooltip>
        <TooltipTrigger
          render={
            <DropdownMenuTrigger
              render={
                <PromptInputButton
                  aria-label={t('Generation mode')}
                  className={cn(
                    'font-medium',
                    value === 'chat'
                      ? 'text-muted-foreground hover:text-foreground hover:bg-muted/70'
                      : 'bg-primary/10 text-primary hover:bg-primary/15'
                  )}
                  disabled={disabled}
                  variant='ghost'
                />
              }
            >
              <ActiveIcon size={16} />
              {value !== 'chat' && (
                <span className='hidden text-xs sm:inline'>
                  {t(activeMeta.labelKey)}
                </span>
              )}
            </DropdownMenuTrigger>
          }
        />
        <TooltipContent>
          <p>{t('Generation mode')}</p>
        </TooltipContent>
      </Tooltip>
      <DropdownMenuContent align='start'>
        {(Object.keys(MODE_META) as PlaygroundMode[]).map((mode) => {
          const meta = MODE_META[mode]
          const Icon = meta.icon
          return (
            <DropdownMenuItem
              key={mode}
              onClick={() => onChange(mode)}
            >
              <Icon className='mr-2' size={16} />
              {t(meta.labelKey)}
            </DropdownMenuItem>
          )
        })}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
