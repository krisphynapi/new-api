/*
Copyright (C) 2023-2026 QuantumNous

This program is free software: you can redistribute it and/or modify
it under the terms of the GNU Affero General Public License as
published by the Free Software Foundation, either version 3 of the
License, or (at your option) any later version.

This program is distributed in the hope that it will be useful, but
WITHOUT ANY WARRANTY; without even the implied warranty of
MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE. See the
GNU Affero General Public License for more details.

You should have received a copy of the GNU Affero General Public License
along with this program. If not, see <https://www.gnu.org/licenses/>.

For commercial licensing, please contact support@quantumnous.com
*/
import { ChevronLeft, ChevronRight, ImagePlus, Loader2, X } from 'lucide-react'
import { useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { Button } from '@/components/ui/button'
import { ImageCropDialog } from '@/components/ui/image-crop-dialog'
import { cn } from '@/lib/utils'

import { uploadMarketImage } from '../api'

export type GalleryValueItem = { url: string; caption: string }

/** 单张图片上传按钮：选完立刻上传，返回 URL。 */
export function ImageUploadButton(props: {
  onUploaded: (url: string) => void
  label?: string
  className?: string
  disabled?: boolean
  sellerMode?: boolean
}) {
  const { t } = useTranslation()
  const inputRef = useRef<HTMLInputElement>(null)
  const [uploading, setUploading] = useState(false)
  const [cropFile, setCropFile] = useState<File | null>(null)

  const upload = async (file: File) => {
    setUploading(true)
    try {
      const res = await uploadMarketImage(file, Boolean(props.sellerMode))
      props.onUploaded(res.url)
      toast.success(t('Uploaded'))
    } catch (error) {
      toast.error(error instanceof Error ? error.message : t('Upload failed'))
    } finally {
      setUploading(false)
      if (inputRef.current) inputRef.current.value = ''
    }
  }

  const pick = (file: File | undefined) => {
    if (!file) return
    if (file.size > 5 * 1024 * 1024) {
      toast.error(t('Image must be under 5MB'))
      return
    }
    // GIF 裁成静态图会丢动画，直接原样上传；其余图片先进裁剪弹窗。
    if (file.type === 'image/gif') {
      void upload(file)
      return
    }
    setCropFile(file)
  }

  return (
    <>
      <input
        ref={inputRef}
        type='file'
        accept='image/png,image/jpeg,image/gif'
        className='hidden'
        onChange={(e) => void pick(e.target.files?.[0])}
      />
      <Button
        type='button'
        variant='outline'
        size='sm'
        disabled={props.disabled || uploading}
        className={cn('gap-1.5', props.className)}
        onClick={() => inputRef.current?.click()}
      >
        {uploading ? (
          <Loader2 className='size-3.5 animate-spin' />
        ) : (
          <ImagePlus className='size-3.5' />
        )}
        {props.label ?? t('Upload image')}
      </Button>
      <ImageCropDialog
        open={Boolean(cropFile)}
        file={cropFile}
        onCancel={() => {
          setCropFile(null)
          if (inputRef.current) inputRef.current.value = ''
        }}
        onCropped={(blob) => {
          const base = cropFile?.name?.replace(/\.\w+$/, '') || 'crop'
          const file = new File([blob], `${base}.jpg`, { type: 'image/jpeg' })
          setCropFile(null)
          void upload(file)
        }}
      />
    </>
  )
}

/** 封面选择：预览 + 上传 + 清除。 */
export function CoverPicker(props: {
  value: string
  onChange: (url: string) => void
  sellerMode?: boolean
}) {
  const { t } = useTranslation()
  return (
    <div className='flex items-center gap-3'>
      <div className='bg-muted relative h-20 w-32 shrink-0 overflow-hidden rounded-md border'>
        {props.value ? (
          <>
            <img src={props.value} alt='' className='size-full object-cover' />
            <button
              type='button'
              className='bg-background/80 hover:bg-background absolute top-1 right-1 rounded-sm p-0.5'
              onClick={() => props.onChange('')}
            >
              <X className='size-3' />
            </button>
          </>
        ) : (
          <div className='text-muted-foreground/50 flex size-full items-center justify-center text-[10px]'>
            {t('No cover')}
          </div>
        )}
      </div>
      <ImageUploadButton
        onUploaded={props.onChange}
        sellerMode={props.sellerMode}
      />
    </div>
  )
}

/** 图集编辑：多图上传、图注、排序、删除。 */
export function GalleryEditor(props: {
  value: GalleryValueItem[]
  onChange: (value: GalleryValueItem[]) => void
  sellerMode?: boolean
}) {
  const { t } = useTranslation()
  const move = (index: number, delta: number) => {
    const next = [...props.value]
    const target = index + delta
    if (target < 0 || target >= next.length) return
    const [item] = next.splice(index, 1)
    next.splice(target, 0, item)
    props.onChange(next)
  }

  return (
    <div className='flex flex-col gap-2'>
      <div className='flex flex-wrap gap-2'>
        {props.value.map((item, index) => (
          <div
            key={`${item.url}-${index}`}
            className='flex w-28 flex-col gap-1'
          >
            <div className='bg-muted relative aspect-[4/3] overflow-hidden rounded-md border'>
              <img src={item.url} alt='' className='size-full object-cover' />
              <div className='bg-background/70 absolute inset-x-0 bottom-0 flex items-center justify-between px-0.5 py-0.5'>
                <button
                  type='button'
                  className='rounded-sm p-0.5'
                  onClick={() => move(index, -1)}
                >
                  <ChevronLeft className='size-3' />
                </button>
                <button
                  type='button'
                  className='rounded-sm p-0.5'
                  onClick={() => move(index, 1)}
                >
                  <ChevronRight className='size-3' />
                </button>
                <button
                  type='button'
                  className='rounded-sm p-0.5'
                  onClick={() =>
                    props.onChange(props.value.filter((_, i) => i !== index))
                  }
                >
                  <X className='size-3' />
                </button>
              </div>
            </div>
            <input
              value={item.caption}
              onChange={(e) => {
                const next = [...props.value]
                next[index] = { ...item, caption: e.target.value }
                props.onChange(next)
              }}
              placeholder={t('Caption')}
              className='border-input bg-background h-6 rounded-sm border px-1.5 text-[10px]'
            />
          </div>
        ))}
        {props.value.length < 9 ? (
          <div className='flex w-28 flex-col justify-center'>
            <ImageUploadButton
              onUploaded={(url) =>
                props.onChange([...props.value, { url, caption: '' }])
              }
              label={t('Add image')}
              sellerMode={props.sellerMode}
            />
          </div>
        ) : null}
      </div>
      <span className='text-muted-foreground text-[10px]'>
        {t('Up to 9 images')}
      </span>
    </div>
  )
}
