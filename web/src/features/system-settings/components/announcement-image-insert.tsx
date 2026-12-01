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
import { ImagePlus, Loader2 } from 'lucide-react'
import { useRef, useState, type ChangeEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { Button } from '@/components/ui/button'

import { uploadAnnouncementImage } from '../api'

const MAX_BYTES = 5 * 1024 * 1024

/**
 * 公告正文插图按钮：选图 -> 上传 -> 把 Markdown 图片语法交给调用方插入正文。
 * 只负责拿 URL，不做任何正文改写，避免和表单状态打架。
 */
export function AnnouncementImageInsert({
  onInsert,
  disabled,
}: {
  onInsert: (markdown: string) => void
  disabled?: boolean
}) {
  const { t } = useTranslation()
  const inputRef = useRef<HTMLInputElement>(null)
  const [uploading, setUploading] = useState(false)

  const handleFile = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0]
    // 立即清空，允许同一个文件连续上传两次
    event.target.value = ''
    if (!file) return

    if (!/^image\/(png|jpeg|gif)$/.test(file.type)) {
      toast.error(t('Only PNG / JPG / GIF images are supported'))
      return
    }
    if (file.size > MAX_BYTES) {
      toast.error(t('Image must be smaller than 5MB'))
      return
    }

    setUploading(true)
    try {
      const res = await uploadAnnouncementImage(file)
      const url = res?.data?.url
      if (!res?.success || !url) {
        toast.error(res?.message || t('Failed to upload image'))
        return
      }
      const alt = file.name.replace(/\.[^.]+$/, '')
      onInsert(`![${alt}](${url})`)
      toast.success(t('Image inserted at the end, drag it wherever you need'))
    } catch (error) {
      toast.error(
        error instanceof Error ? error.message : t('Failed to upload image')
      )
    } finally {
      setUploading(false)
    }
  }

  return (
    <>
      <input
        ref={inputRef}
        type='file'
        accept='image/png,image/jpeg,image/gif'
        className='hidden'
        onChange={handleFile}
      />
      <Button
        type='button'
        variant='outline'
        size='sm'
        disabled={disabled || uploading}
        onClick={() => inputRef.current?.click()}
      >
        {uploading ? (
          <Loader2 className='h-4 w-4 animate-spin' />
        ) : (
          <ImagePlus className='h-4 w-4' />
        )}
        {uploading ? t('Uploading...') : t('Insert image')}
      </Button>
    </>
  )
}
