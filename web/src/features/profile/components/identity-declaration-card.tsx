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
import { Globe2, ShieldCheck } from 'lucide-react'
import { useCallback, useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { Skeleton } from '@/components/ui/skeleton'
import { TitledCard } from '@/components/ui/titled-card'
import { handleServerError } from '@/lib/handle-server-error'

// spec 047：声明卡改用「需声明分组」专用接口。
// 之前用的是 getUserUsableGroups()（用户全部可用分组），导致声明完成后
// 卡片把用户所有分组都列出来（老板反馈「只勾了 3 个却显示全部分组」）。
import { getDeclaredOverseasGroups, submitIdentityDeclaration } from '../api'
import type { UserProfile } from '../types'

// ============================================================================
// IdentityDeclarationCard —— 个人资料页「身份声明」卡片（spec 039）
// ============================================================================
//
// 业务背景：本站不向中国大陆地区提供。用户需在此确认「自己不是中国大陆用户」，
// 声明记录后其账户才可解锁「需声明分组」（各类海外模型分组）。
//
// 声明不可撤回；服务端只留痕（时间戳 + 来源 IP），协议正文由前端承载。
// 硬拦截在服务端（middleware/auth.go），本卡片只是入口与状态展示。

/** 协议条款（i18n key 为英文原文，见 locales） */
const DECLARATION_CLAUSES = [
  'I declare that I am not a resident of mainland China and do not access or use this service from mainland China.',
  'I understand and agree that this service is not provided to mainland China, and that I am solely responsible for complying with the laws of my location and any relevant jurisdiction.',
  'I undertake not to use VPN, proxies, tunnels, Tor, remote desktop, or any other technical means to conceal, forge, or bypass the regional check.',
  'I fully understand that if I bypass the regional restriction in any way, all consequences (including but not limited to account suspension, service termination, data deletion, and legal liability) shall be borne by me alone and are unrelated to the service provider.',
  'I acknowledge that this declaration will be recorded together with the confirmation time and my account information.',
  'This declaration takes effect immediately upon confirmation and cannot be withdrawn.',
] as const

interface IdentityDeclarationCardProps {
  profile: UserProfile | null
  loading: boolean
  /** 声明成功后刷新资料 */
  onProfileUpdate: () => void
}

export function IdentityDeclarationCard({
  profile,
  loading,
  onProfileUpdate,
}: IdentityDeclarationCardProps) {
  const { t } = useTranslation()
  const [dialogOpen, setDialogOpen] = useState(false)
  const [agreed, setAgreed] = useState(false)
  const [submitting, setSubmitting] = useState(false)
  const [groups, setGroups] = useState<string[]>([])
  const [groupsLoading, setGroupsLoading] = useState(false)
  // 身份声明总开关：关闭时整张卡片不渲染（declaration_setting.enabled）
  const [enabled, setEnabled] = useState<boolean | null>(null)

  const declared = (profile?.declaration_accepted_at ?? 0) > 0

  const renderGroupList = () => {
    if (groupsLoading) {
      return <span className='opacity-60'>{t('Loading…')}</span>
    }
    if (groups.length > 0) {
      return <span className='text-foreground'>{groups.join('、')}</span>
    }
    return <span className='opacity-60'>{t('None')}</span>
  }

  const loadGroups = useCallback(async () => {
    setGroupsLoading(true)
    try {
      // spec 047：只拉「需身份声明」的那几个分组（管理员在分组定价页勾选的），
      // 而不是用户全部可用分组。这样卡片文案「你可以使用以下分组」
      // 才名副其实，且老板删分组后会同步消失。
      const res = await getDeclaredOverseasGroups()
      setEnabled(res.enabled !== false)
      if (res.success && Array.isArray(res.data)) {
        setGroups(res.data)
      } else {
        setGroups([])
      }
    } catch {
      // 分组列表只是展示信息，拉取失败不打扰用户
      setGroups([])
      setEnabled(null)
    } finally {
      setGroupsLoading(false)
    }
  }, [])

  // 无论是否已声明都要拉一次：接口同时返回声明开关状态，
  // 开关关闭时整张卡片隐藏。已声明用户额外展示解锁的分组列表。
  useEffect(() => {
    void loadGroups()
  }, [loadGroups])

  const handleSubmit = async () => {
    if (!agreed) return
    setSubmitting(true)
    try {
      const res = await submitIdentityDeclaration()
      if (res.success) {
        toast.success(t('Declaration recorded'))
        setDialogOpen(false)
        setAgreed(false)
        onProfileUpdate()
        void loadGroups()
      } else {
        handleServerError(res, t('Operation failed'))
      }
    } catch (error) {
      handleServerError(error, t('Operation failed'))
    } finally {
      setSubmitting(false)
    }
  }

  // 声明开关关闭：整张卡片消失，用户看不到任何认证入口
  if (enabled === false) return null
  // 开关状态未取到前不闪现卡片
  if (enabled === null) return null

  if (loading) {
    return (
      <TitledCard
        title={t('Overseas models')}
        description={t(
          'Using overseas model groups requires confirming that you are not a mainland China user'
        )}
        icon={<Globe2 className='h-4 w-4' />}
        iconTone='info'
        disableHoverEffect
      >
        <div className='space-y-2'>
          <Skeleton className='h-4 w-40' />
          <Skeleton className='h-3 w-full' />
        </div>
      </TitledCard>
    )
  }

  // profile 为 null 说明资料接口没返回（登录态失效 / 网络失败）。
  // 此时**绝不能**显示「您尚未声明」—— 那会让已声明用户被误判为未声明，
  // 进而重复走声明流程。改为显式的加载失败提示。
  if (!profile) {
    return (
      <TitledCard
        title={t('Overseas models')}
        description={t(
          'Using overseas model groups requires confirming that you are not a mainland China user'
        )}
        icon={<Globe2 className='h-4 w-4' />}
        iconTone='info'
        disableHoverEffect
      >
        <p className='text-destructive text-sm leading-6'>
          {t('Failed to load profile. Please refresh and try again.')}
        </p>
      </TitledCard>
    )
  }

  return (
    <>
      <TitledCard
        title={t('Overseas models')}
        description={t(
          'Using overseas model groups requires confirming that you are not a mainland China user'
        )}
        icon={<Globe2 className='h-4 w-4' />}
        iconTone='info'
        disableHoverEffect
        action={
          declared ? null : (
            <Button size='sm' onClick={() => setDialogOpen(true)}>
              {t('Declare now')}
            </Button>
          )
        }
      >
        {declared ? (
          <div className='space-y-2'>
            <p className='text-sm font-medium text-emerald-600 dark:text-emerald-400'>
              {t('Declaration recorded')}
            </p>
            <p className='text-muted-foreground text-sm leading-6'>
              {t(
                'You have confirmed that you are not a mainland China user. You may use the following groups:'
              )}{' '}
              {renderGroupList()}
            </p>
          </div>
        ) : (
          <p className='text-muted-foreground text-sm leading-6'>
            {t(
              'You have not declared yet. Confirm that you are not a mainland China user to unlock overseas model groups.'
            )}
          </p>
        )}
      </TitledCard>

      <Dialog open={dialogOpen} onOpenChange={setDialogOpen}>
        <DialogContent className='sm:max-w-lg'>
          <DialogHeader>
            <DialogTitle>
              {t('Non-mainland-China user declaration')}
            </DialogTitle>
            <DialogDescription>
              {t(
                'Please read the following declaration carefully. It takes effect once confirmed and cannot be withdrawn.'
              )}
            </DialogDescription>
          </DialogHeader>

          <div className='max-h-[46vh] space-y-3 overflow-y-auto rounded-md border p-3 text-sm leading-6'>
            {DECLARATION_CLAUSES.map((clause) => (
              <p key={clause} className='text-muted-foreground'>
                {t(clause)}
              </p>
            ))}
          </div>

          <label className='flex items-start gap-2.5 text-sm'>
            <Checkbox
              checked={agreed}
              onCheckedChange={(value) => setAgreed(value === true)}
              className='mt-0.5'
            />
            <span className='text-muted-foreground leading-5'>
              {t(
                'I have read and agree to the above declaration, and I accept all consequences of any circumvention.'
              )}
            </span>
          </label>

          <DialogFooter>
            <Button
              variant='outline'
              onClick={() => setDialogOpen(false)}
              disabled={submitting}
            >
              {t('Cancel')}
            </Button>
            <Button onClick={handleSubmit} disabled={!agreed || submitting}>
              <ShieldCheck className='mr-2 h-4 w-4' />
              {submitting ? t('Submitting…') : t('Confirm declaration')}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  )
}
