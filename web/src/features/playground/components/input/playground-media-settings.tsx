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
import { Settings2Icon } from 'lucide-react'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'

import { PromptInputButton } from '@/components/ai-elements/prompt-input'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from '@/components/ui/popover'
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from '@/components/ui/tooltip'
import { cn } from '@/lib/utils'

import { IMAGE_COUNT_OPTIONS } from '../../constants'
import {
  IMAGE_ASPECT_RATIOS,
  IMAGE_RESOLUTION_TIERS,
  guessAspectRatio,
  imageSizeFor,
  normalizeCustomImageSize,
  parseImageSize,
} from '../../lib/media/image-resolution'
import type { PlaygroundConfig, PlaygroundMode } from '../../types'

export type PlaygroundMediaVoiceOption = {
  id: string
  name?: string
}

function getMediaSettingsLabel(
  mode: PlaygroundMode,
  t: (key: string) => string
): string {
  if (mode === 'image') return t('Image size')
  if (mode === 'audio') return t('Voice')
  return t('Duration (seconds)')
}

type PlaygroundMediaSettingsProps = {
  config: PlaygroundConfig
  disabled?: boolean
  mode: PlaygroundMode
  voices: PlaygroundMediaVoiceOption[]
  /** 打开「音频处理」面板（异步任务：格式/音色/历史记录）。 */
  onOpenAudioPanel?: () => void
  onConfigChange: <K extends keyof PlaygroundConfig>(
    key: K,
    value: PlaygroundConfig[K]
  ) => void
}

/**
 * 媒体模式参数（spec 208）：图像尺寸与张数 / 音色 / 视频时长。
 */
export function PlaygroundMediaSettings({
  config,
  disabled,
  mode,
  voices,
  onOpenAudioPanel,
  onConfigChange,
}: PlaygroundMediaSettingsProps) {
  const { t } = useTranslation()
  if (mode === 'chat') return null

  const kindLabel = getMediaSettingsLabel(mode, t)

  const trigger = (
    <PromptInputButton
      aria-label={kindLabel}
      className='text-muted-foreground hover:text-foreground hover:bg-muted/70 bg-primary/10 text-primary font-medium'
      disabled={disabled}
      variant='ghost'
    >
      <Settings2Icon size={16} />
      <span className='hidden text-xs sm:inline'>{kindLabel}</span>
    </PromptInputButton>
  )

  return (
    <Popover>
      <Tooltip>
        <TooltipTrigger render={<PopoverTrigger render={trigger} />} />
        <TooltipContent>
          <p>{kindLabel}</p>
        </TooltipContent>
      </Tooltip>
      <PopoverContent
        align='start'
        className='w-64 space-y-3 p-3'
        collisionPadding={8}
        side='top'
        sideOffset={8}
      >
        {mode === 'image' && (
          <ImageResolutionControls
            config={config}
            onConfigChange={onConfigChange}
          />
        )}

        {mode === 'image' && (
          <div className='space-y-1.5'>
            <div className='text-sm font-medium'>{t('Image count')}</div>
            <div className='grid grid-cols-4 gap-1.5'>
              {IMAGE_COUNT_OPTIONS.map((count) => (
                <button
                  className={cn(
                    'rounded-md border px-2 py-1.5 text-xs transition-colors',
                    config.imageCount === count
                      ? 'border-primary bg-primary/10 text-primary font-medium'
                      : 'hover:bg-muted/60 border-border text-foreground'
                  )}
                  key={count}
                  onClick={() => onConfigChange('imageCount', count)}
                  type='button'
                >
                  {count}
                </button>
              ))}
            </div>
            <div className='text-muted-foreground text-[11px]'>
              {t('Images generated per request (n)')}
            </div>
          </div>
        )}

        {mode === 'audio' && (
          <div className='space-y-1.5'>
            <div className='text-sm font-medium'>{t('Voice')}</div>
            <div className='flex flex-wrap gap-1.5'>
              {voices.map((voice) => (
                <button
                  className={cn(
                    'max-w-full truncate rounded-md border px-2 py-1 text-xs transition-colors',
                    config.voice === voice.id
                      ? 'border-primary bg-primary/10 text-primary font-medium'
                      : 'hover:bg-muted/60 border-border text-foreground'
                  )}
                  key={voice.id}
                  onClick={() => onConfigChange('voice', voice.id)}
                  title={voice.name}
                  type='button'
                >
                  {voice.name || voice.id}
                </button>
              ))}
            </div>
            <Input
              className='h-8 text-xs'
              onChange={(event) => onConfigChange('voice', event.target.value)}
              placeholder={t('Custom voice id')}
              value={config.voice}
            />
            {onOpenAudioPanel && (
              <Button
                className='h-8 w-full text-xs'
                onClick={onOpenAudioPanel}
                size='sm'
                type='button'
                variant='outline'
              >
                {t('Audio processing (format / tasks)')}
              </Button>
            )}
          </div>
        )}

        {mode === 'video' && (
          <div className='space-y-1.5'>
            <div className='text-sm font-medium'>{t('Duration (seconds)')}</div>
            <Input
              max={3600}
              min={1}
              onChange={(event) => {
                const parsed = Number.parseInt(event.target.value, 10)
                onConfigChange(
                  'videoSeconds',
                  Number.isFinite(parsed) && parsed > 0
                    ? Math.min(parsed, 3600)
                    : 1
                )
              }}
              type='number'
              value={config.videoSeconds}
            />
          </div>
        )}
      </PopoverContent>
    </Popover>
  )
}

type ImageResolutionControlsProps = Pick<
  PlaygroundMediaSettingsProps,
  'config' | 'onConfigChange'
>

/** Resolution tier + aspect ratio selector that resolves to an explicit WxH
 * `size` for the image endpoint. Custom WxH is accepted as a fallback for
 * models/providers with non-standard outputs. */
function ImageResolutionControls({
  config,
  onConfigChange,
}: ImageResolutionControlsProps) {
  const { t } = useTranslation()
  const [customSize, setCustomSize] = useState('')
  const parsed = parseImageSize(config.imageSize)
  const activeRatio =
    parsed.ratio ?? guessAspectRatio(config.imageSize) ?? '1:1'

  const selectTier = (tier: (typeof IMAGE_RESOLUTION_TIERS)[number]) => {
    onConfigChange('imageSize', imageSizeFor(tier, activeRatio))
  }
  const selectRatio = (ratio: (typeof IMAGE_ASPECT_RATIOS)[number]) => {
    const tier = parsed.tier ?? '1K'
    onConfigChange('imageSize', imageSizeFor(tier, ratio))
  }
  const applyCustom = () => {
    const normalized = normalizeCustomImageSize(customSize)
    if (!normalized) return
    onConfigChange('imageSize', normalized)
    setCustomSize('')
  }

  return (
    <div className='space-y-2.5'>
      <div className='space-y-1.5'>
        <div className='text-sm font-medium'>{t('Resolution')}</div>
        <div className='grid grid-cols-5 gap-1.5'>
          {(['auto', ...IMAGE_RESOLUTION_TIERS] as const).map((tier) => {
            const selected =
              tier === 'auto' ? parsed.auto : parsed.tier === tier
            return (
              <button
                className={cn(
                  'rounded-md border px-1 py-1.5 text-xs transition-colors',
                  selected
                    ? 'border-primary bg-primary/10 text-primary font-medium'
                    : 'hover:bg-muted/60 border-border text-foreground'
                )}
                key={tier}
                onClick={() =>
                  tier === 'auto'
                    ? onConfigChange('imageSize', 'auto')
                    : selectTier(tier)
                }
                type='button'
              >
                {tier === 'auto' ? t('Auto') : tier}
              </button>
            )
          })}
        </div>
      </div>
      {!parsed.auto && (
        <div className='space-y-1.5'>
          <div className='text-sm font-medium'>{t('Aspect Ratio')}</div>
          <div className='grid grid-cols-4 gap-1.5'>
            {IMAGE_ASPECT_RATIOS.map((ratio) => (
              <button
                className={cn(
                  'rounded-md border px-1 py-1.5 text-xs transition-colors',
                  activeRatio === ratio
                    ? 'border-primary bg-primary/10 text-primary font-medium'
                    : 'hover:bg-muted/60 border-border text-foreground'
                )}
                key={ratio}
                onClick={() => selectRatio(ratio)}
                type='button'
              >
                {ratio}
              </button>
            ))}
          </div>
        </div>
      )}
      <div className='space-y-1.5'>
        <div className='text-sm font-medium'>{t('Custom size')}</div>
        <div className='flex gap-1.5'>
          <Input
            aria-label={t('Custom size')}
            className='h-8 text-xs'
            onChange={(event) => setCustomSize(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Enter') applyCustom()
            }}
            placeholder='1024x1024'
            value={customSize}
          />
          <Button
            className='h-8 shrink-0 px-2 text-xs'
            disabled={!normalizeCustomImageSize(customSize)}
            onClick={applyCustom}
            size='sm'
            type='button'
            variant='outline'
          >
            {t('Apply')}
          </Button>
        </div>
        <div className='text-muted-foreground text-[11px]'>
          {parsed.custom
            ? config.imageSize
            : t('Width x height, e.g. 2048x2048')}
        </div>
      </div>
    </div>
  )
}
