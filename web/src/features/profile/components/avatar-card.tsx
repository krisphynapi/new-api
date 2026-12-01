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
import { Image as ImageIcon, Link, RotateCcw, Upload } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Skeleton } from '@/components/ui/skeleton'
import { TitledCard } from '@/components/ui/titled-card'
import { UserAvatar } from '@/components/ui/user-avatar'
import { AVATAR_SOURCE_GITHUB, isSafeAvatarUrl } from '@/lib/avatar'
import { handleServerError } from '@/lib/handle-server-error'

import { deleteUserAvatar, uploadUserAvatar } from '../api'
import type { UpdateUserRequest, UserProfile } from '../types'

// ============================================================================
// AvatarCard —— 个人设置页「头像」卡片（spec 036 / 043）
// ============================================================================
//
// 支持四种设置方式（老板确认）：
//   1. 链接式：填写 http(s) 头像链接；
//   2. 本地上传：选图片，服务端重编码 PNG 落盘；
//   3. 恢复默认：清除自定义头像，回退 GitHub / 字母头像；
//   4. **使用 GitHub 头像**（spec 043）：显式切回 GitHub 头像。
//      未绑定 GitHub 时按钮**灰色禁用**，并提示先绑定。
//
// 绑定 GitHub 的用户，未自定义头像时自动使用 GitHub 头像（由 resolveAvatarUrl 回退）。

const MAX_UPLOAD_BYTES = 5 * 1024 * 1024

interface AvatarCardProps {
  profile: UserProfile | null
  loading: boolean
  /** 提交链接式头像（复用 useProfile.updateProfile，内部已 toast + 静默刷新） */
  updateProfile: (data: UpdateUserRequest) => Promise<boolean>
  /** 上传 / 恢复默认后刷新资料 */
  onProfileUpdate: () => void
}

export function AvatarCard({
  profile,
  loading,
  updateProfile,
  onProfileUpdate,
}: AvatarCardProps) {
  const { t } = useTranslation()
  const [input, setInput] = useState('')
  const [saving, setSaving] = useState(false)
  const [uploading, setUploading] = useState(false)
  const fileRef = useRef<HTMLInputElement>(null)

  // 资料刷新后同步输入框（如上传后 avatar 变为自托管路径）
  useEffect(() => {
    setInput(profile?.avatar ?? '')
  }, [profile?.avatar])

  if (loading) {
    return (
      <TitledCard
        title={t('Avatar')}
        description={t('Set your avatar via a link')}
        icon={<ImageIcon className='h-4 w-4' />}
        iconTone='info'
        disableHoverEffect
      >
        <div className='flex items-center gap-4'>
          <Skeleton className='h-16 w-16 rounded-full' />
          <div className='flex-1 space-y-2'>
            <Skeleton className='h-9 w-full' />
            <Skeleton className='h-3 w-52' />
          </div>
        </div>
      </TitledCard>
    )
  }

  const busy = saving || uploading

  /** 是否已绑定 GitHub —— 决定「使用 GitHub 头像」按钮可用性（spec 043） */
  const githubBound = (profile?.github_id ?? '').trim().length > 0

  const handleSave = async () => {
    const value = input.trim()
    if (value && !isSafeAvatarUrl(value)) {
      toast.error(t('Avatar link must start with http:// or https://'))
      return
    }
    setSaving(true)
    try {
      await updateProfile({ avatar: value })
    } finally {
      setSaving(false)
    }
  }

  const handlePickFile = () => fileRef.current?.click()

  const handleFileChange = async (
    event: React.ChangeEvent<HTMLInputElement>
  ) => {
    const file = event.target.files?.[0]
    // 清空 value，允许用户连续选择同一个文件
    event.target.value = ''
    if (!file) return
    if (!/^image\/(png|jpeg|gif)$/i.test(file.type)) {
      toast.error(t('Only PNG / JPG / GIF images are supported'))
      return
    }
    if (file.size > MAX_UPLOAD_BYTES) {
      toast.error(t('Image must not exceed 5MB'))
      return
    }
    setUploading(true)
    try {
      const res = await uploadUserAvatar(file)
      if (res.success) {
        toast.success(t('Avatar updated'))
        onProfileUpdate()
      } else {
        handleServerError(res, t('Failed to upload avatar'))
      }
    } catch (error) {
      handleServerError(error, t('Failed to upload avatar'))
    } finally {
      setUploading(false)
    }
  }

  const handleReset = async () => {
    setSaving(true)
    try {
      const res = await deleteUserAvatar()
      if (res.success) {
        toast.success(t('Restored default avatar'))
        setInput('')
        onProfileUpdate()
      } else {
        handleServerError(res, t('Operation failed'))
      }
    } catch (error) {
      handleServerError(error, t('Operation failed'))
    } finally {
      setSaving(false)
    }
  }

  /**
   * 显式切回 GitHub 头像（spec 043）。
   *
   * 写入特殊值 `github` 而非真实 URL：前端 resolveAvatarUrl 识别该值并用
   * 绑定的 github_id 拼 GitHub 官方头像地址。后端会校验必须已绑定 GitHub。
   */
  const handleUseGithubAvatar = async () => {
    if (!githubBound || busy) return
    setSaving(true)
    try {
      const ok = await updateProfile({ avatar: AVATAR_SOURCE_GITHUB })
      if (ok) setInput('')
    } finally {
      setSaving(false)
    }
  }

  return (
    <TitledCard
      title={t('Avatar')}
      description={t('Set your avatar via a link')}
      icon={<ImageIcon className='h-4 w-4' />}
      iconTone='info'
      disableHoverEffect
    >
      <div className='flex flex-col gap-4 sm:flex-row sm:items-start'>
        <UserAvatar
          source={profile}
          className='ring-background h-16 w-16 shrink-0 rounded-full ring-2'
          fallbackClassName='text-lg'
        />
        <div className='min-w-0 flex-1 space-y-2'>
          <Input
            value={input}
            onChange={(event) => setInput(event.target.value)}
            placeholder={t('Avatar link (optional)')}
            maxLength={512}
            inputMode='url'
            autoComplete='off'
            spellCheck={false}
            disabled={busy}
          />
          <p className='text-muted-foreground text-xs'>
            {t('GitHub-bound users automatically get an avatar')}
          </p>
        </div>
      </div>

      <div className='mt-4 flex flex-wrap items-center justify-between gap-2'>
        <div className='flex items-center gap-2'>
          <Button
            variant='outline'
            size='sm'
            onClick={handlePickFile}
            disabled={busy}
          >
            <Upload />
            {uploading ? t('Uploading…') : t('Upload image')}
          </Button>
          <Button
            variant='ghost'
            size='sm'
            onClick={handleReset}
            disabled={busy}
          >
            <RotateCcw />
            {t('Reset to default')}
          </Button>
          {/* spec 043：未绑定 GitHub 时灰色禁用，并说明原因 */}
          <Button
            variant='ghost'
            size='sm'
            onClick={handleUseGithubAvatar}
            disabled={busy || !githubBound}
            title={
              githubBound
                ? undefined
                : t('Bind GitHub on the bindings page to use its avatar')
            }
          >
            <Link />
            {t('Use GitHub avatar')}
          </Button>
        </div>
        <div className='flex items-center gap-2'>
          <Button
            variant='ghost'
            size='sm'
            onClick={() => setInput(profile?.avatar ?? '')}
            disabled={busy}
          >
            {t('Cancel')}
          </Button>
          <Button size='sm' onClick={handleSave} disabled={busy}>
            {t('Save avatar')}
          </Button>
        </div>
      </div>

      <input
        ref={fileRef}
        type='file'
        accept='image/png,image/jpeg,image/gif'
        className='hidden'
        onChange={handleFileChange}
      />
    </TitledCard>
  )
}
