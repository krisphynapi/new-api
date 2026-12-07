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

import { cn } from '@/lib/utils'

import type { PlaygroundMode } from '../../types'

const MODES: PlaygroundMode[] = ['chat', 'image', 'audio', 'video']

/** 单张方块边长与每张露出的侧边宽度：四张重叠 3/4，整条 28 + 7×3 = 49px。 */
const CARD_SIZE = 28
const PEEK = 7
const STRIP_WIDTH = CARD_SIZE + PEEK * (MODES.length - 1)

const MODE_META: Record<
  PlaygroundMode,
  { icon: typeof MessageSquareIcon; labelKey: string; accent: string }
> = {
  chat: { icon: MessageSquareIcon, labelKey: 'Chat', accent: 'text-primary' },
  image: { icon: ImageIcon, labelKey: 'Image', accent: 'text-violet-500' },
  audio: { icon: AudioLinesIcon, labelKey: 'Audio', accent: 'text-cyan-500' },
  video: { icon: ClapperboardIcon, labelKey: 'Video', accent: 'text-amber-500' },
}

type PlaygroundModeSelectorProps = {
  disabled?: boolean
  value: PlaygroundMode
  onChange: (value: PlaygroundMode) => void
}

/**
 * 游乐场模式切换（spec 208）：聊天 / 图像 / 音频 / 视频。
 *
 * 四张方块横向重叠 3/4，每张只露 7px 侧边，当前模式永远在最左上、完整可见，
 * 点一次整条按环形把下一张顶上来。整条 49×28px，不占工具栏横向空间。
 */
export function PlaygroundModeSelector({
  disabled,
  value,
  onChange,
}: PlaygroundModeSelectorProps) {
  const { t } = useTranslation()
  const index = MODES.indexOf(value)
  const nextMode = MODES[(index + 1) % MODES.length]
  const interactive = !disabled

  return (
    <div
      aria-disabled={disabled || undefined}
      aria-label={t('Generation mode')}
      className={cn(
        'relative shrink-0 rounded-lg',
        interactive ? 'cursor-pointer' : 'pointer-events-none opacity-60'
      )}
      data-testid='playground-mode-strip'
      onClick={interactive ? () => onChange(nextMode) : undefined}
      onKeyDown={
        interactive
          ? (event) => {
              if (event.key === 'Enter' || event.key === ' ') {
                event.preventDefault()
                onChange(nextMode)
              }
            }
          : undefined
      }
      role='button'
      style={{ height: CARD_SIZE, width: STRIP_WIDTH }}
      tabIndex={interactive ? 0 : -1}
      title={t('Click to switch generation mode')}
    >
      {MODES.map((mode, modeIndex) => {
        const meta = MODE_META[mode]
        const Icon = meta.icon
        const isActive = mode === value
        // 环形顺序：当前模式排在 0，其余依次向右露出 7px。
        const slot = (modeIndex - index + MODES.length) % MODES.length

        return (
          <span
            key={mode}
            className={cn(
              'absolute top-0 flex items-center justify-center rounded-md border bg-card shadow-sm transition-all duration-300 motion-reduce:transition-none',
              isActive
                ? 'border-primary/45 z-10'
                : 'border-border/60 hover:bg-muted/60'
            )}
            data-active={isActive || undefined}
            style={{ height: CARD_SIZE, left: slot * PEEK, width: CARD_SIZE, zIndex: MODES.length - slot }}
            title={t(meta.labelKey)}
          >
            <Icon
              className={cn(
                'shrink-0',
                isActive ? meta.accent : 'text-muted-foreground/70'
              )}
              size={14}
            />
          </span>
        )
      })}
    </div>
  )
}
