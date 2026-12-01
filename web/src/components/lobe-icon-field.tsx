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
import { Loader2, Upload } from 'lucide-react'
import { useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { Button } from '@/components/ui/button'
import { Combobox } from '@/components/ui/combobox'
import { api } from '@/lib/api'
import { getLobeIcon, getLobeIconNames } from '@/lib/lobe-icon'

export function LobeIconField(props: {
  id?: string
  value: string
  onChange: (value: string) => void
  allowInheritance?: boolean
  inheritedIcon?: string
  inheritedName?: string
}) {
  const { t } = useTranslation()
  const [custom, setCustom] = useState(false)
  const fileRef = useRef<HTMLInputElement>(null)
  const [uploading, setUploading] = useState(false)

  // spec 068：上传自定义图标 → 服务端校验/重编码 PNG → 返回 /api/vendor/icon/<32hex>
  const uploadIcon = async (file: File) => {
    const formData = new FormData()
    formData.append('icon', file)
    setUploading(true)
    try {
      const res = await api.post('/api/vendors/icon', formData)
      const data = res.data as {
        success?: boolean
        message?: string
        data?: { icon?: string }
      }
      if (!data?.success || !data?.data?.icon) {
        throw new Error(data?.message || t('Upload failed'))
      }
      props.onChange(data.data.icon)
      toast.success(t('Custom icon uploaded'))
    } catch (error) {
      const message =
        (error as { response?: { data?: { message?: string } } })?.response?.data
          ?.message || (error instanceof Error ? error.message : '')
      toast.error(message || t('Upload failed'))
    } finally {
      setUploading(false)
      if (fileRef.current) fileRef.current.value = ''
    }
  }
  const usesCustom = !props.allowInheritance || Boolean(props.value) || custom
  const options = useMemo(
    () =>
      getLobeIconNames().map((name) => ({
        value: name,
        label: name,
        icon: getLobeIcon(name, 18),
      })),
    []
  )
  const effectiveIcon = props.value || props.inheritedIcon
  return (
    <div className='space-y-3'>
      {props.allowInheritance && (
        <div className='flex flex-wrap gap-2'>
          <Button
            type='button'
            size='sm'
            variant={!usesCustom ? 'secondary' : 'outline'}
            aria-pressed={!usesCustom}
            onClick={() => {
              setCustom(false)
              props.onChange('')
            }}
          >
            {t('Inherit vendor icon')}
          </Button>
          <Button
            type='button'
            size='sm'
            variant={usesCustom ? 'secondary' : 'outline'}
            aria-pressed={usesCustom}
            onClick={() => setCustom(true)}
          >
            {t('Custom model icon')}
          </Button>
        </div>
      )}
      {usesCustom && (
        <div className='flex min-w-0 items-center gap-2'>
          <Combobox
            id={props.id}
            options={options}
            value={props.value}
            onValueChange={(value) => props.onChange(value ?? '')}
            allowCustomValue
            searchPlaceholder={t('Search icons or enter an icon key')}
            emptyText={t('No matching icons')}
            className='min-w-0 flex-1'
          />
          {props.value && (
            <Button
              type='button'
              variant='ghost'
              size='sm'
              onClick={() => props.onChange('')}
            >
              {t('Clear')}
            </Button>
          )}
        </div>
      )}
      {usesCustom && (
        <div className='flex flex-wrap items-center gap-2'>
          <input
            ref={fileRef}
            type='file'
            accept='image/png,image/jpeg,image/gif'
            className='hidden'
            onChange={(event) => {
              const file = event.target.files?.[0]
              if (file) void uploadIcon(file)
            }}
          />
          <Button
            type='button'
            size='sm'
            variant='outline'
            disabled={uploading}
            onClick={() => fileRef.current?.click()}
          >
            {uploading ? (
              <Loader2 className='mr-2 h-4 w-4 animate-spin' />
            ) : (
              <Upload className='mr-2 h-4 w-4' />
            )}
            {t('Upload custom icon')}
          </Button>
          <span className='text-muted-foreground text-xs'>
            {t('PNG / JPG / GIF, up to 5MB')}
          </span>
        </div>
      )}
      <div className='bg-muted/40 flex items-center gap-3 rounded-lg border p-3'>
        <span className='flex size-9 shrink-0 items-center justify-center'>
          {getLobeIcon(effectiveIcon, 28)}
        </span>
        <div className='min-w-0 text-xs'>
          <p className='font-medium'>{t('Effective icon')}</p>
          <p className='text-muted-foreground break-all'>
            {effectiveIcon || t('Default placeholder')}
          </p>
          {props.allowInheritance && !props.value && (
            <p className='text-muted-foreground'>
              {t('Inherited from {{vendor}}', {
                vendor: props.inheritedName || t('No vendor'),
              })}
            </p>
          )}
        </div>
      </div>
      {usesCustom && (
        <p className='text-muted-foreground text-xs'>
          {t('Select a suggested icon or keep an existing advanced icon key.')}
        </p>
      )}
    </div>
  )
}
