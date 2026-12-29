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
import { Check, Eye, FileText, Loader2, ShieldX } from 'lucide-react'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { Textarea } from '@/components/ui/textarea'
import { cn } from '@/lib/utils'

import {
  auditMarketProduct,
  getAdminProductDetail,
  getAdminTestContent,
  useInvalidateMarket,
  useMarketAudits,
  type MarketAdminProduct,
  type MarketAuditItem,
} from '../api'
import { grass } from '../format'

const PATCH_FIELD_NAMES: Record<string, string> = {
  name: '名称',
  subtitle: '副标题',
  description: '描述',
  cover_url: '封面',
  gallery: '图集',
  specs: '规格',
  faq: '常见问题',
  purchase_notes: '购买须知',
  category: '分类',
  price_quota: '价格',
  deliver_type: '发货方式',
  stock_mode: '库存模式',
  quota_per_code: '每码额度',
  remain_stock: '库存数量',
  purchase_limit: '限购',
  visible_groups: '可见分组',
  success_tips: '成功提示',
  sort_order: '排序',
  content_cipher: '共享内容',
  content_nonce: '共享内容',
  test_cipher: '测试卡密',
  test_nonce: '测试卡密',
}

/** 把待审补丁 JSON 的字段名翻成中文，用于审核卡片上「改了哪些」。 */
function marketPatchLabels(raw: string): string[] {
  try {
    const parsed = JSON.parse(raw) as Record<string, unknown>
    const names = Object.keys(parsed).map(
      (key) => PATCH_FIELD_NAMES[key] ?? key
    )
    return Array.from(new Set(names))
  } catch {
    return []
  }
}

type RejectTarget = MarketAuditItem | null

export function AuditPanel() {
  const { t } = useTranslation()
  const invalidate = useInvalidateMarket()
  const [status, setStatus] = useState(0)
  const query = useMarketAudits(status, true)
  const rows = query.data ?? []
  const [reject, setReject] = useState<RejectTarget>(null)
  const [note, setNote] = useState('')
  const [busy, setBusy] = useState(false)
  const [testView, setTestView] = useState<{
    name: string
    content: string
  } | null>(null)
  const [detail, setDetail] = useState<MarketAdminProduct | null>(null)
  const [detailLoading, setDetailLoading] = useState(false)

  const openDetail = async (row: MarketAuditItem) => {
    setDetailLoading(true)
    try {
      setDetail(await getAdminProductDetail(row.id))
    } catch (error) {
      toast.error(
        error instanceof Error ? error.message : t('Operation failed')
      )
    } finally {
      setDetailLoading(false)
    }
  }

  const parseList = <T,>(raw: string): T[] => {
    if (!raw) return []
    try {
      const parsed = JSON.parse(raw)
      return Array.isArray(parsed) ? (parsed as T[]) : []
    } catch {
      return []
    }
  }

  const approve = async (row: MarketAuditItem) => {
    setBusy(true)
    try {
      await auditMarketProduct(row.id, 'approve', '')
      toast.success(t('Approved and on shelf'))
      void invalidate()
    } catch (error) {
      toast.error(
        error instanceof Error ? error.message : t('Operation failed')
      )
    } finally {
      setBusy(false)
    }
  }

  const showTest = async (row: { id: number; name: string }) => {
    try {
      const res = await getAdminTestContent(row.id)
      setTestView({
        name: row.name,
        content: res.content || t('No test code on file'),
      })
    } catch (error) {
      toast.error(
        error instanceof Error ? error.message : t('Operation failed')
      )
    }
  }

  const submitReject = async () => {
    if (!reject) return
    if (!note.trim()) {
      toast.error(t('Reason is required'))
      return
    }
    setBusy(true)
    try {
      await auditMarketProduct(reject.id, 'reject', note.trim())
      toast.success(t('Rejected'))
      setNote('')
      setReject(null)
      void invalidate()
    } catch (error) {
      toast.error(
        error instanceof Error ? error.message : t('Operation failed')
      )
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className='flex flex-col gap-3'>
      <div className='flex flex-wrap items-center gap-x-5 gap-y-2 border-b'>
        {(
          [
            [0, t('Pending review')],
            [1, t('Approved')],
            [2, t('Rejected')],
          ] as const
        ).map(([value, label]) => (
          <button
            key={value}
            type='button'
            onClick={() => setStatus(value)}
            className={cn(
              'relative -mb-px shrink-0 border-b-2 border-transparent pb-2 text-xs whitespace-nowrap transition-colors',
              status === value
                ? 'border-foreground text-foreground font-medium'
                : 'text-muted-foreground hover:text-foreground'
            )}
          >
            {label}
          </button>
        ))}
        <span className='text-muted-foreground ml-auto pb-2 text-[11px]'>
          {t('Seller submitted products need review before going on sale')}
        </span>
      </div>

      {query.isLoading ? (
        <div className='text-muted-foreground rounded-md border px-4 py-12 text-center text-xs'>
          {t('Loading...')}
        </div>
      ) : rows.length === 0 ? (
        <div className='text-muted-foreground rounded-md border px-4 py-12 text-center text-xs'>
          {t('Nothing to review')}
        </div>
      ) : (
        <div className='bg-card divide-border divide-y overflow-hidden rounded-md border'>
          {rows.map((row) => (
            <div key={row.id} className='bg-card flex gap-3 px-3 py-3 sm:gap-4'>
              <div className='bg-muted aspect-[4/3] w-20 shrink-0 overflow-hidden rounded-sm border sm:w-24'>
                {row.cover_url ? (
                  <img
                    src={row.cover_url}
                    alt=''
                    className='size-full object-cover'
                  />
                ) : (
                  <div className='text-muted-foreground/50 flex size-full items-center justify-center text-[10px]'>
                    {t('No cover')}
                  </div>
                )}
              </div>
              <div className='flex min-w-0 flex-1 flex-col gap-1'>
                <div className='flex items-center gap-2'>
                  <span className='truncate text-sm font-medium'>
                    {row.name}
                  </span>
                  <Badge
                    variant='secondary'
                    className='shrink-0 rounded-sm text-[10px]'
                  >
                    #{row.seller_user_id}
                  </Badge>
                </div>
                <div className='text-muted-foreground line-clamp-2 text-[11px]'>
                  {row.subtitle || row.description || '—'}
                </div>
                <div className='text-muted-foreground flex flex-wrap gap-x-3 font-mono text-[10px]'>
                  <span>{grass(row.price_quota)}</span>
                  <span>
                    {row.deliver_type === 'quota_redemption'
                      ? t('Quota code')
                      : t('Card code')}
                  </span>
                  <span>#{row.id}</span>
                </div>
                {row.pending_patch ? (
                  <div className='text-[10px] text-amber-600'>
                    {t('Change pending review')} ·{' '}
                    {marketPatchLabels(row.pending_patch).join('、')}
                  </div>
                ) : null}
                {row.audit_note ? (
                  <div className='text-[10px] text-red-500'>
                    {row.audit_note}
                  </div>
                ) : null}
                <div className='mt-auto flex flex-wrap items-center gap-1.5 pt-1'>
                  <Button
                    variant='outline'
                    size='sm'
                    className='h-7 gap-1 text-[11px]'
                    disabled={detailLoading}
                    onClick={() => void openDetail(row)}
                  >
                    {detailLoading ? (
                      <Loader2 className='size-3 animate-spin' />
                    ) : (
                      <FileText className='size-3' />
                    )}
                    {t('View details')}
                  </Button>
                  <Button
                    variant='outline'
                    size='sm'
                    className='h-7 gap-1 text-[11px]'
                    onClick={() => void showTest(row)}
                  >
                    <Eye className='size-3' />
                    {t('Test card code')}
                  </Button>
                  <Button
                    size='sm'
                    className='h-7 gap-1 text-[11px]'
                    disabled={busy}
                    onClick={() => void approve(row)}
                  >
                    {busy ? (
                      <Loader2 className='size-3 animate-spin' />
                    ) : (
                      <Check className='size-3' />
                    )}
                    {t('Approve')}
                  </Button>
                  <Button
                    variant='destructive'
                    size='sm'
                    className='h-7 gap-1 text-[11px]'
                    disabled={busy}
                    onClick={() => {
                      setReject(row)
                      setNote('')
                    }}
                  >
                    <ShieldX className='size-3' />
                    {t('Reject')}
                  </Button>
                </div>
              </div>
            </div>
          ))}
        </div>
      )}

      <Dialog
        open={Boolean(reject)}
        onOpenChange={(v) => !v && setReject(null)}
      >
        <DialogContent className='sm:max-w-md'>
          <DialogHeader>
            <DialogTitle className='text-base'>
              {reject?.name} · {t('Reject')}
            </DialogTitle>
            <DialogDescription className='text-xs'>
              {t('The seller sees this reason on the product card')}
            </DialogDescription>
          </DialogHeader>
          <Textarea
            value={note}
            onChange={(e) => setNote(e.target.value)}
            className='min-h-[80px] text-xs'
            placeholder={t('Reason (required, written to audit log)')}
          />
          <DialogFooter className='gap-2'>
            <Button variant='outline' onClick={() => setReject(null)}>
              {t('Cancel')}
            </Button>
            <Button
              variant='destructive'
              disabled={busy}
              onClick={() => void submitReject()}
              className='gap-1.5'
            >
              {busy ? (
                <Loader2 className='size-4 animate-spin' />
              ) : (
                <ShieldX className='size-4' />
              )}
              {t('Reject')}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog
        open={Boolean(detail)}
        onOpenChange={(v) => !v && setDetail(null)}
      >
        <DialogContent className='flex max-h-[90vh] flex-col sm:max-w-2xl'>
          <DialogHeader>
            <DialogTitle className='text-base'>
              {detail?.name} · #{detail?.id}
            </DialogTitle>
            <DialogDescription className='text-xs'>
              {t('Full listing as the seller submitted it')}
            </DialogDescription>
          </DialogHeader>
          {detail ? (
            <div className='flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto pr-1 text-xs'>
              {detail.cover_url ? (
                <img
                  src={detail.cover_url}
                  alt=''
                  className='max-h-56 w-full rounded-md border object-contain'
                />
              ) : null}
              <div className='text-muted-foreground flex flex-wrap gap-x-4 gap-y-1 font-mono text-[11px]'>
                <span>{grass(detail.price_quota)}</span>
                <span>{t('Remaining {{n}}', { n: detail.remain_stock })}</span>
                <span>{t('Sold {{n}}', { n: detail.sold })}</span>
                <span>
                  {detail.seller_user_id === 0
                    ? t('Official')
                    : `${t('User listing')} #${detail.seller_user_id}`}
                </span>
                <span>
                  {detail.deliver_type === 'quota_redemption'
                    ? t('Quota code')
                    : detail.stock_mode === 'copyable'
                      ? t('Copyable')
                      : t('Card code')}
                </span>
              </div>
              {detail.subtitle ? (
                <div className='font-medium'>{detail.subtitle}</div>
              ) : null}
              <section className='flex flex-col gap-1'>
                <span className='text-muted-foreground text-[10px]'>
                  {t('Description (Markdown)')}
                </span>
                <div className='bg-muted/40 rounded-md border px-3 py-2 whitespace-pre-wrap'>
                  {detail.description || '—'}
                </div>
              </section>
              {parseList<{ k: string; v: string }>(detail.specs).length > 0 ? (
                <section className='flex flex-col gap-1'>
                  <span className='text-muted-foreground text-[10px]'>
                    {t('Specs')}
                  </span>
                  <div className='rounded-md border px-3 py-2'>
                    {parseList<{ k: string; v: string }>(detail.specs).map(
                      (row, i) => (
                        <div
                          key={i}
                          className='flex justify-between gap-3 py-0.5'
                        >
                          <span className='text-muted-foreground'>{row.k}</span>
                          <span className='text-right'>{row.v}</span>
                        </div>
                      )
                    )}
                  </div>
                </section>
              ) : null}
              {parseList<{ q: string; a: string }>(detail.faq).length > 0 ? (
                <section className='flex flex-col gap-1'>
                  <span className='text-muted-foreground text-[10px]'>
                    {t('FAQ')}
                  </span>
                  {parseList<{ q: string; a: string }>(detail.faq).map(
                    (row, i) => (
                      <div
                        key={i}
                        className='bg-muted/40 rounded-md border px-3 py-2'
                      >
                        <div className='font-medium'>{row.q}</div>
                        <div className='text-muted-foreground whitespace-pre-wrap'>
                          {row.a}
                        </div>
                      </div>
                    )
                  )}
                </section>
              ) : null}
              {detail.purchase_notes ? (
                <section className='flex flex-col gap-1'>
                  <span className='text-muted-foreground text-[10px]'>
                    {t('Purchase notes')}
                  </span>
                  <div className='rounded-md border px-3 py-2 whitespace-pre-wrap'>
                    {detail.purchase_notes}
                  </div>
                </section>
              ) : null}
              {detail.success_tips ? (
                <section className='flex flex-col gap-1'>
                  <span className='text-muted-foreground text-[10px]'>
                    {t('Success tips')}
                  </span>
                  <div className='rounded-md border px-3 py-2 whitespace-pre-wrap'>
                    {detail.success_tips}
                  </div>
                </section>
              ) : null}
              {parseList<{ url: string }>(detail.gallery).length > 0 ? (
                <section className='flex flex-col gap-1'>
                  <span className='text-muted-foreground text-[10px]'>
                    {t('Gallery')}
                  </span>
                  <div className='grid grid-cols-3 gap-2 sm:grid-cols-4'>
                    {parseList<{ url: string }>(detail.gallery).map(
                      (img, i) => (
                        <img
                          key={i}
                          src={img.url}
                          alt=''
                          className='aspect-square w-full rounded-md border object-cover'
                        />
                      )
                    )}
                  </div>
                </section>
              ) : null}
              {detail.audit_note ? (
                <div className='text-[11px] text-red-500'>
                  {detail.audit_note}
                </div>
              ) : null}
            </div>
          ) : null}
          <DialogFooter className='shrink-0 flex-wrap gap-2'>
            <Button
              variant='outline'
              size='sm'
              className='gap-1'
              onClick={() => {
                if (detail) void showTest({ id: detail.id, name: detail.name })
              }}
            >
              <Eye className='size-3.5' />
              {t('Test card code')}
            </Button>
            <Button variant='outline' onClick={() => setDetail(null)}>
              {t('Cancel')}
            </Button>{' '}
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog
        open={Boolean(testView)}
        onOpenChange={(v) => !v && setTestView(null)}
      >
        <DialogContent className='sm:max-w-md'>
          <DialogHeader>
            <DialogTitle className='text-base'>
              {testView?.name} · {t('Test card code')}
            </DialogTitle>
            <DialogDescription className='text-xs'>
              {t('Every reveal is audited')}
            </DialogDescription>
          </DialogHeader>
          <div className='bg-muted/40 rounded-md border px-3 py-2'>
            <span className='font-mono text-xs break-all whitespace-pre-wrap'>
              {testView?.content}
            </span>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  )
}
