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
import { CircleAlertIcon, DownloadIcon, Loader2Icon } from 'lucide-react'
import { useTranslation } from 'react-i18next'

import { Shimmer } from '@/components/ai-elements/shimmer'

import type { MessageMedia } from '../../types'
import { VoicePlayer } from './voice-player'

function getPendingLabelKey(kind: MessageMedia['kind']): string {
  if (kind === 'image') return 'Generating image...'
  if (kind === 'audio') return 'Generating audio...'
  return 'Generating video...'
}

type MediaMessageProps = {
  media: MessageMedia
}

/**
 * 游乐场媒体直出渲染（spec 208）：图像 / 语音 / 视频内联展示，
 * 视频生成完成后可直接点开预览播放。
 */
export function MediaMessage({ media }: MediaMessageProps) {
  const { t } = useTranslation()

  if (media.status === 'error') {
    return (
      <div className='text-destructive bg-destructive/10 flex items-start gap-2 rounded-lg p-3 text-sm'>
        <CircleAlertIcon className='mt-0.5 size-4 shrink-0' />
        <span className='min-w-0 break-words'>
          {media.errorText || t('Media generation failed')}
        </span>
      </div>
    )
  }

  if (media.status === 'pending') {
    return (
      <div className='text-muted-foreground flex items-center gap-2 py-1 text-sm'>
        <Loader2Icon className='size-4 animate-spin' />
        <Shimmer duration={1}>{t(getPendingLabelKey(media.kind))}</Shimmer>
      </div>
    )
  }

  if (!media.url) {
    // 有 assetKey 说明二进制还在 IndexedDB，恢复中；否则才是真的失效。
    if (media.assetKey) {
      return (
        <div className='text-muted-foreground flex items-center gap-2 py-1 text-sm'>
          <Loader2Icon className='size-4 animate-spin' />
          {t('Loading media...')}
        </div>
      )
    }
    return (
      <div className='text-muted-foreground bg-muted/40 rounded-lg p-3 text-sm'>
        {t('This media result was session-only and has expired.')}
      </div>
    )
  }

  if (media.kind === 'image') {
    const urls = media.urls?.length ? media.urls : media.url ? [media.url] : []
    // 多图（n > 1）按网格铺开；单图保持原来的大图样式。
    if (urls.length > 1) {
      return (
        <div className='flex w-full flex-col items-start gap-1.5'>
          <div className='grid w-full max-w-xl grid-cols-2 gap-1.5'>
            {urls.map((url, index) => (
              <a
                className='block'
                href={url}
                key={`${url}-${index}`}
                rel='noreferrer'
                target='_blank'
              >
                <img
                  alt={t('Generated image')}
                  className='max-h-64 w-full rounded-lg border object-cover'
                  src={url}
                />
              </a>
            ))}
          </div>
          <MediaDownloadButton url={urls[0]} />
        </div>
      )
    }
    return (
      <div className='flex w-full flex-col items-start gap-1.5'>
        <a href={media.url} rel='noreferrer' target='_blank'>
          <img
            alt={t('Generated image')}
            className='max-h-96 max-w-full rounded-lg border'
            src={media.url}
          />
        </a>
        <MediaDownloadButton url={media.url ?? ''} />
      </div>
    )
  }

  if (media.kind === 'audio') {
    return (
      <div className='flex w-full flex-col items-start gap-1.5'>
        {/* 微信风格语音气泡（spec 220）：白色、左侧尖角，点击播放/暂停。
            音频二进制存 IndexedDB，切页/刷新后仍可播放。 */}
        <VoicePlayer src={media.url} />
      </div>
    )
  }

  return (
    <div className='flex w-full flex-col items-start gap-1.5'>
      <video
        className='max-h-96 w-full max-w-xl rounded-lg border bg-black'
        controls
        preload='metadata'
        src={media.url}
      />
      <MediaDownloadButton url={media.url} />
    </div>
  )
}

function MediaDownloadButton({ url }: { url: string }) {
  const { t } = useTranslation()
  return (
    <a
      className='ring-offset-background focus-visible:ring-ring border-border text-foreground hover:bg-muted/60 inline-flex h-7 items-center gap-1 rounded-md border px-2 text-xs font-medium transition-colors focus-visible:ring-2 focus-visible:outline-none'
      href={url}
      rel='noreferrer'
      target='_blank'
    >
      <DownloadIcon size={12} />
      {t('Open in new window')}
    </a>
  )
}
