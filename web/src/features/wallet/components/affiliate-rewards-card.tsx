/*
Copyright (C) 2023-2026 QuantumNous

This program is free software: you can redistribute it and/or modify
it under the terms of the GNU Affero General Public License as published by
the Free Software Foundation, either version 3 of the License, or
(at your option) any later version.

This program is distributed in the hope that it will be useful,
but WITHOUT ANY WARRANTY; without even the implied warranty of
MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE. See the
GNU Affero General Public License for more details.

You should have received a copy of the GNU Affero General Public License
along with this program. If not, see <https://www.gnu.org/licenses/>.

For commercial licensing, please contact support@quantumnous.com
*/
import { Coins, Share2 } from 'lucide-react'
import { useCallback, useEffect, useMemo, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { CopyButton } from '@/components/copy-button'
import { Button } from '@/components/ui/button'
import { Card, CardContent } from '@/components/ui/card'
import { Checkbox } from '@/components/ui/checkbox'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { IconBadge } from '@/components/ui/icon-badge'
import { Input } from '@/components/ui/input'
import { Skeleton } from '@/components/ui/skeleton'
import { api } from '@/lib/api'
import { formatCurrencyFromUSD } from '@/lib/currency'
import { formatQuota } from '@/lib/format'
import {
  REFERRAL_DECLARATION_FALLBACK,
  parseReferralDeclaration,
  resolveReferralDeclaration,
} from '@/lib/referral-declaration'
import { statusQueryOptions } from '@/lib/status-query'
import { submitReferralDeclaration } from '@/features/profile/api'

import type { ReferralStats } from '../types'

// 声明文案由 /api/status 下发（语言 → 文案），按当前界面语言解析；
// 管理员在「系统设置 / 控制台内容 → 推荐声明」里按语言维护。

interface ReferralProgramCardProps {
  stats: ReferralStats | null
  affiliateLink: string
  onTransferInvite: () => void
  onTransferRebate: () => void
  complianceConfirmed?: boolean
  loading?: boolean
}

type TransferKind = 'invite' | 'rebate'

export function ReferralProgramCard({
  stats,
  affiliateLink,
  onTransferInvite,
  onTransferRebate,
  complianceConfirmed = true,
  loading,
}: ReferralProgramCardProps) {
  const { t } = useTranslation()
  const { i18n } = useTranslation()
  const [dialogOpen, setDialogOpen] = useState(false)
  const [agreed, setAgreed] = useState(false)
  const [submitting, setSubmitting] = useState(false)
  const [confirmed, setConfirmed] = useState(false)
  const [pendingAction, setPendingAction] = useState<TransferKind | null>(null)
  const statusQuery = useQuery(statusQueryOptions)
  const declarationByLang = useMemo(
    () =>
      parseReferralDeclaration(
        (statusQuery.data as Record<string, unknown> | undefined)
          ?.ReferralDeclaration
      ),
    [statusQuery.data]
  )
  const declaration = useMemo(
    () =>
      resolveReferralDeclaration(
        declarationByLang,
        i18n.resolvedLanguage || i18n.language || 'en'
      ) || REFERRAL_DECLARATION_FALLBACK,
    [declarationByLang, i18n.resolvedLanguage, i18n.language]
  )
  const [countdown, setCountdown] = useState(5)

  // 读取用户推荐声明确认状态（文案走 /api/status）
  const loadDeclaration = useCallback(async () => {
    try {
      const prof = await api.get<{
        success: boolean
        data?: { referral_declaration_accepted_at?: number }
      }>('/api/user/self')
      setConfirmed((prof.data?.data?.referral_declaration_accepted_at ?? 0) > 0)
    } catch {
      /* 忽略 */
    }
  }, [])

  useEffect(() => {
    void loadDeclaration()
  }, [loadDeclaration])

  // 打开弹窗时启动 5 秒倒计时
  useEffect(() => {
    if (!dialogOpen) return
    setAgreed(false)
    setCountdown(5)
    const timer = setInterval(() => {
      setCountdown((c) => (c > 0 ? c - 1 : 0))
    }, 1000)
    return () => clearInterval(timer)
  }, [dialogOpen])

  const canConfirm = agreed && countdown <= 0

  let confirmLabel = t('Confirm declaration')
  if (countdown > 0) {
    confirmLabel = t('Please wait {{countdown}}s', { countdown })
  }
  if (submitting) {
    confirmLabel = t('Submitting…')
  }

  const handleConfirm = async () => {
    if (!canConfirm) return
    setSubmitting(true)
    try {
      const res = await submitReferralDeclaration()
      if (res.success) {
        setConfirmed(true)
        setDialogOpen(false)
        toast.success(t('Declaration recorded'))
        const action = pendingAction
        setPendingAction(null)
        if (action === 'invite') onTransferInvite()
        if (action === 'rebate') onTransferRebate()
      } else {
        toast.error(res.message || t('Operation failed'))
      }
    } catch {
      toast.error(t('Operation failed'))
    } finally {
      setSubmitting(false)
    }
  }

  const requestTransfer = (kind: TransferKind) => {
    if (!confirmed) {
      setPendingAction(kind)
      setDialogOpen(true)
      return
    }
    if (kind === 'invite') onTransferInvite()
    else onTransferRebate()
  }

  if (loading) {
    return (
      <Card data-card-hover='false' className='rounded-lg bg-card py-0'>
        <CardContent className='grid gap-4 p-4 sm:p-5'>
          <Skeleton className='h-5 w-40' />
          <Skeleton className='h-14 rounded-md' />
          <Skeleton className='h-24 rounded-md' />
        </CardContent>
      </Card>
    )
  }

  const affCount = stats?.aff_count ?? 0
  const paidInvitees = stats?.paid_invitee_count ?? 0
  const paidAmount = stats?.paid_amount ?? 0
  const invitePending = stats?.invite_pending ?? 0
  const inviteHistory = stats?.invite_history ?? 0
  const rebatePending = stats?.rebate_pending ?? 0
  const rebateHistory = stats?.rebate_history ?? 0

  // 只要开关打开或仍有余额/历史，就显示该机制（关掉一个不影响另一个）
  const showInvite =
    stats?.invite_enabled === true || invitePending > 0 || inviteHistory > 0
  const showRebate =
    stats?.rebate_enabled === true || rebatePending > 0 || rebateHistory > 0

  return (
    <Card data-card-hover='false' className='rounded-lg bg-card py-0'>
      <CardContent className='space-y-4 p-4 sm:p-5'>
        <div className='flex min-w-0 items-center gap-3 border-b pb-3'>
          <IconBadge tone='chart-3'>
            <Share2 />
          </IconBadge>
          <div className='min-w-0'>
            <h3 className='truncate text-sm font-semibold'>
              {t('Referral program')}
            </h3>
            <p className='text-muted-foreground line-clamp-1 text-xs'>
              {t(
                'Invite friends to sign up for rewards, and earn a rebate when they top up.'
              )}
            </p>
          </div>
        </div>

        {/* 共享统计：邀请人数 / 充值人数 / 充值总金额 */}
        <div className='grid grid-cols-3 gap-2 rounded-md border bg-muted/30 p-3 text-center'>
          {[
            [t('Total invited'), String(affCount)],
            [t('Invited users who topped up'), String(paidInvitees)],
            [t('Total top-up amount'), formatCurrencyFromUSD(paidAmount)],
          ].map(([label, value]) => (
            <div key={label}>
              <div className='text-muted-foreground truncate text-[10px] font-medium tracking-wider uppercase'>
                {label}
              </div>
              <div className='mt-0.5 truncate text-sm font-semibold tabular-nums'>
                {value}
              </div>
            </div>
          ))}
        </div>
        <p className='text-muted-foreground/80 -mt-1 text-[11px] leading-snug'>
          {t(
            'Top-up stats include historical orders; rebates apply only to top-ups made after rebates were enabled, so earlier top-ups do not earn rebates.'
          )}
        </p>

        <div className='flex items-center gap-2'>
          <Input
            value={affiliateLink}
            readOnly
            className='border-muted bg-background/70 h-9 min-w-0 flex-1 font-mono text-xs'
          />
          <CopyButton
            value={affiliateLink}
            variant='outline'
            className='bg-background size-9 shrink-0'
            iconClassName='size-4'
            tooltip={t('Copy referral link')}
            aria-label={t('Copy referral link')}
          />
        </div>

        {showInvite || showRebate ? (
          <div className='grid gap-2 sm:grid-cols-2'>
            {showInvite ? (
              <div className='rounded-md border bg-background/60 p-3'>
                <div className='flex items-center gap-1.5'>
                  <Share2 className='text-muted-foreground size-3.5' />
                  <span className='text-xs font-semibold'>
                    {t('Invite rewards')}
                  </span>
                </div>
                <p className='text-muted-foreground mt-0.5 text-[11px]'>
                  {t('Earned when friends sign up with your link.')}
                </p>
                <div className='mt-2 grid grid-cols-2 gap-2 text-center'>
                  <div>
                    <div className='text-muted-foreground text-[10px] uppercase'>
                      {t('Pending')}
                    </div>
                    <div className='text-sm font-semibold tabular-nums'>
                      {formatQuota(invitePending)}
                    </div>
                  </div>
                  <div>
                    <div className='text-muted-foreground text-[10px] uppercase'>
                      {t('Total Earned')}
                    </div>
                    <div className='text-sm font-semibold tabular-nums'>
                      {formatQuota(inviteHistory)}
                    </div>
                  </div>
                </div>
                <Button
                  onClick={() => requestTransfer('invite')}
                  disabled={!complianceConfirmed || invitePending <= 0}
                  className='mt-2 h-8 w-full px-3'
                  size='sm'
                  variant='outline'
                >
                  {t('Transfer to Balance')}
                </Button>
              </div>
            ) : null}

            {showRebate ? (
              <div className='rounded-md border bg-background/60 p-3'>
                <div className='flex items-center gap-1.5'>
                  <Coins className='text-muted-foreground size-3.5' />
                  <span className='text-xs font-semibold'>
                    {t('Top-up rebate')}
                  </span>
                </div>
                <p className='text-muted-foreground mt-0.5 text-[11px]'>
                  {t('Earned when invited friends pay for a top-up.')}
                </p>
                <div className='mt-2 grid grid-cols-2 gap-2 text-center'>
                  <div>
                    <div className='text-muted-foreground text-[10px] uppercase'>
                      {t('Pending')}
                    </div>
                    <div className='text-sm font-semibold tabular-nums'>
                      {formatQuota(rebatePending)}
                    </div>
                  </div>
                  <div>
                    <div className='text-muted-foreground text-[10px] uppercase'>
                      {t('Total Earned')}
                    </div>
                    <div className='text-sm font-semibold tabular-nums'>
                      {formatQuota(rebateHistory)}
                    </div>
                  </div>
                </div>
                <Button
                  onClick={() => requestTransfer('rebate')}
                  disabled={!complianceConfirmed || rebatePending <= 0}
                  className='mt-2 h-8 w-full px-3'
                  size='sm'
                  variant='outline'
                >
                  {t('Transfer to Balance')}
                </Button>
              </div>
            ) : null}
          </div>
        ) : (
          <p className='text-muted-foreground text-xs'>
            {t(
              'Referral rewards are currently disabled by the administrator.'
            )}
          </p>
        )}

        {!confirmed ? (
          <p className='text-muted-foreground text-xs'>
            {t(
              'Referral reward transfer requires confirming the compliance declaration.'
            )}
            <Button
              variant='link'
              size='sm'
              className='h-auto p-0 px-1 text-xs'
              onClick={() => {
                setPendingAction(null)
                setDialogOpen(true)
              }}
            >
              {t('Review & confirm')}
            </Button>
          </p>
        ) : null}
        {!complianceConfirmed ? (
          <p className='text-muted-foreground text-xs'>
            {t(
              'Referral reward transfer is disabled until the administrator confirms compliance terms.'
            )}
          </p>
        ) : null}
      </CardContent>

      <Dialog open={dialogOpen} onOpenChange={setDialogOpen}>
        <DialogContent className='sm:max-w-lg'>
          <DialogHeader>
            <DialogTitle>{t('Referral compliance declaration')}</DialogTitle>
            <DialogDescription>
              {t(
                'Please read the following declaration carefully. It is recorded on your account and takes effect once confirmed.'
              )}
            </DialogDescription>
          </DialogHeader>
          <div className='max-h-[46vh] space-y-3 overflow-y-auto rounded-md border p-3 text-sm leading-6'>
            <p className='text-muted-foreground'>{declaration}</p>
          </div>
          <label className='flex items-start gap-2.5 text-sm'>
            <Checkbox
              checked={agreed}
              onCheckedChange={(value) => setAgreed(value === true)}
              className='mt-0.5'
            />
            <span className='text-muted-foreground leading-5'>
              {t(
                'I have read and agree to the declaration. I understand that violating it leads to quota clawback and account pre-deletion.'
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
            <Button onClick={handleConfirm} disabled={!canConfirm || submitting}>
              {confirmLabel}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </Card>
  )
}
