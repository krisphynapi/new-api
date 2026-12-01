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
import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'

import { cn } from '@/lib/utils'

type VoicePlayerProps = {
  className?: string
  src: string
}

/** 微信语音条样式：秒数 + 双引号，最短显示 1"。 */
function formatVoiceDuration(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds <= 0) return '1"'
  return `${Math.max(1, Math.round(seconds))}"`
}

/**
 * 语音气泡播放器（spec 220）：仿微信语音条——白色圆角气泡、左侧小尖角、
 * 时长 + 声波图标，点击整条气泡播放/暂停。
 */
export function VoicePlayer({ className, src }: VoicePlayerProps) {
  const { t } = useTranslation()
  const audioRef = useRef<HTMLAudioElement | null>(null)
  const [playing, setPlaying] = useState(false)
  const [duration, setDuration] = useState(0)

  useEffect(() => {
    setPlaying(false)
    setDuration(0)
  }, [src])

  const toggle = () => {
    const audio = audioRef.current
    if (!audio) return
    if (audio.paused) {
      void audio.play()
    } else {
      audio.pause()
    }
  }

  // 微信里语音条宽度随时长增长，这里做同样的视觉暗示。
  const seconds = Number.isFinite(duration) ? Math.max(1, Math.round(duration)) : 1
  const bubbleWidth = Math.min(220, 88 + seconds * 8)

  return (
    <div className={cn('flex w-full items-center', className)}>
      <audio
        onDurationChange={(event) => {
          const value = event.currentTarget.duration
          if (Number.isFinite(value)) setDuration(value)
        }}
        onEnded={() => setPlaying(false)}
        onPause={() => setPlaying(false)}
        onPlay={() => setPlaying(true)}
        preload='metadata'
        ref={audioRef}
        src={src}
      />

      <button
        aria-label={playing ? t('Pause') : t('Play')}
        className='relative flex items-center justify-center rounded-lg border border-black/5 bg-white px-3.5 py-2.5 text-neutral-900 shadow-sm transition-colors hover:bg-neutral-50'
        onClick={toggle}
        style={{ width: bubbleWidth }}
        type='button'
      >
        {/* 左侧小尖角：气泡从左边来（assistant 侧） */}
        <span
          aria-hidden='true'
          className='absolute top-1/2 -left-[5px] size-2.5 -translate-y-1/2 rotate-45 rounded-[2px] border-b border-l border-black/5 bg-white'
        />
        <span className='flex w-full items-center justify-between gap-2'>
          <span className='text-[15px] leading-none font-medium tabular-nums'>
            {formatVoiceDuration(duration)}
          </span>
          <span
            aria-hidden='true'
            className={cn(
              'flex items-center gap-[2px]',
              playing && 'text-primary'
            )}
            data-testid='voice-wave'
          >
            <svg
              fill='none'
              height='20'
              viewBox='0 0 24 24'
              width='20'
              xmlns='http://www.w3.org/2000/svg'
            >
              <circle cx='4.5' cy='12' fill='currentColor' r='1.6' />
              <path
                className={cn(playing && 'animate-pulse')}
                d='M8.5 9.2a4.4 4.4 0 0 1 0 5.6'
                stroke='currentColor'
                strokeLinecap='round'
                strokeWidth='1.8'
              />
              <path
                className={cn(playing && 'animate-pulse')}
                d='M12.4 6.6a8.6 8.6 0 0 1 0 10.8'
                stroke='currentColor'
                strokeLinecap='round'
                strokeWidth='1.8'
                style={{ animationDelay: '150ms' }}
              />
              <path
                className={cn(playing && 'animate-pulse')}
                d='M16.3 4a12.8 12.8 0 0 1 0 16'
                stroke='currentColor'
                strokeLinecap='round'
                strokeWidth='1.8'
                style={{ animationDelay: '300ms' }}
              />
            </svg>
          </span>
        </span>
      </button>
    </div>
  )
}
