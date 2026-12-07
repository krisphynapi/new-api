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
import {
  Eye,
  KeyRound,
  Loader2,
  PackagePlus,
  Pencil,
  Plus,
  RefreshCw,
  ShieldCheck,
  Trash2,
} from 'lucide-react'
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
import { formatQuota } from '@/lib/format'
import { cn } from '@/lib/utils'

import {
  deleteSellerProduct,
  getSellerProductDetail,
  paySellerDeposit,
  useMarketSellerDeposit,
  getSellerTestContent,
  importSellerStock,
  setSellerProductStatus,
  useInvalidateMarket,
  useMarketSellerProducts,
  useMarketSellerStats,
  type MarketAdminProduct,
  type MarketSellerProduct,
} from '../api'
import { ProductEditor } from './product-editor'

function auditBadge(status: number, note: string, t: (key: string) => string) {
  if (status === 0)
    return (
      <Badge variant='outline' className='text-[10px] border-amber-500/60 text-amber-600'>
        {t('Pending review')}
      </Badge>
    )
  if (status === 2)
    return (
      <Badge variant='destructive' className='text-[10px]' title={note}>
        {t('Rejected')}
      </Badge>
    )
  return (
    <Badge className='text-[10px]'>
      {t('Approved')}
    </Badge>
  )
}

function MiniStat(props: { label: string; value: string; hint?: string }) {
  return (
    <div className='bg-muted/40 hover:border-primary/40 flex min-w-0 flex-col gap-0.5 rounded-lg border px-3 py-2 transition-colors duration-200'>
      <span className='text-muted-foreground text-[10px]'>{props.label}</span>
      <span className='truncate font-mono text-sm font-semibold'>{props.value}</span>
      {props.hint ? <span className='text-muted-foreground text-[10px]'>{props.hint}</span> : null}
    </div>
  )
}

export function SellerPanel() {
  const { t } = useTranslation()
  const invalidate = useInvalidateMarket()
  const products = useMarketSellerProducts(true)
  const stats = useMarketSellerStats(true)
  const deposit = useMarketSellerDeposit(true)
  const depositAmount = deposit.data?.amount ?? 0
  const needsDeposit = depositAmount > 0 && !deposit.data?.paid
  const [depositing, setDepositing] = useState(false)

  const [editorOpen, setEditorOpen] = useState(false)
  const [editing, setEditing] = useState<MarketAdminProduct | null>(null)
  const [loadingEdit, setLoadingEdit] = useState(false)
  const [stockTarget, setStockTarget] = useState<MarketSellerProduct | null>(null)
  const [stockText, setStockText] = useState('')
  const [stockBusy, setStockBusy] = useState(false)
  const [testView, setTestView] = useState<{ name: string; content: string } | null>(null)

  const rows = products.data?.items ?? []
  const limit = products.data?.limit ?? 20
  const stat = stats.data

  const openNew = () => {
    if (needsDeposit) {
      toast.error(t('Pay the seller deposit first'))
      return
    }
    setEditing(null)
    setEditorOpen(true)
  }

  const payDeposit = async () => {
    setDepositing(true)
    try {
      await paySellerDeposit()
      toast.success(t('Deposit paid'))
      void invalidate()
    } catch (error) {
      toast.error(error instanceof Error ? error.message : t('Operation failed'))
    } finally {
      setDepositing(false)
    }
  }

  const openEdit = async (id: number) => {
    setLoadingEdit(true)
    try {
      const detail = await getSellerProductDetail(id)
      setEditing(detail)
      setEditorOpen(true)
    } catch (error) {
      toast.error(error instanceof Error ? error.message : t('Operation failed'))
    } finally {
      setLoadingEdit(false)
    }
  }

  const toggle = async (row: MarketSellerProduct) => {
    if (row.status !== 1 && row.force_off === 1) {
      toast.error(t('Offline by admin. Contact admin to restore.'))
      return
    }
    try {
      await setSellerProductStatus(row.id, row.status === 1 ? 0 : 1)
      toast.success(t('Saved'))
      void invalidate()
    } catch (error) {
      toast.error(error instanceof Error ? error.message : t('Operation failed'))
    }
  }

  const remove = async (row: MarketSellerProduct) => {
    if (!window.confirm(`${t('Delete product')}：${row.name} ?`)) return
    try {
      await deleteSellerProduct(row.id)
      toast.success(t('Deleted'))
      void invalidate()
    } catch (error) {
      toast.error(error instanceof Error ? error.message : t('Operation failed'))
    }
  }

  const viewTest = async (row: MarketSellerProduct) => {
    try {
      const res = await getSellerTestContent(row.id)
      setTestView({ name: row.name, content: res.content || t('No test code on file') })
    } catch (error) {
      toast.error(error instanceof Error ? error.message : t('Operation failed'))
    }
  }

  const submitStock = async () => {
    if (!stockTarget) return
    if (!stockText.trim()) {
      toast.error(t('Nothing to import'))
      return
    }
    setStockBusy(true)
    try {
      const res = await importSellerStock(stockTarget.id, stockText.trim())
      toast.success(
        t('Imported {{imported}}, duplicated {{duplicated}}', {
          imported: res.imported,
          duplicated: res.duplicated,
        })
      )
      setStockText('')
      setStockTarget(null)
      void invalidate()
    } catch (error) {
      toast.error(error instanceof Error ? error.message : t('Import failed'))
    } finally {
      setStockBusy(false)
    }
  }

  if (products.isLoading) {
    return (
      <div className='text-muted-foreground rounded-lg border border-dashed px-4 py-16 text-center text-xs'>
        {t('Loading...')}
      </div>
    )
  }

  return (
    <div className='flex flex-col gap-3'>
      {needsDeposit ? (
        <div className='market-card-enter flex flex-wrap items-center gap-3 rounded-lg border border-amber-500/40 bg-amber-500/5 px-3 py-2.5'>
          <ShieldCheck className='size-4 shrink-0 text-amber-600' />
          <div className='flex min-w-0 flex-col gap-0.5'>
            <span className='text-xs font-medium'>{t('Seller deposit required')}</span>
            <span className='text-muted-foreground text-[11px]'>
              {t('One-time seller deposit (≈ ¥5), non-refundable')}
            </span>
          </div>
          <div className='ml-auto flex items-center gap-2'>
            <span className='font-mono text-sm font-semibold'>{formatQuota(depositAmount)}</span>
            <Button size='sm' className='gap-1.5' disabled={depositing} onClick={() => void payDeposit()}>
              {depositing ? <Loader2 className='size-3.5 animate-spin' /> : null}
              {t('Pay deposit')}
            </Button>
          </div>
        </div>
      ) : null}
      {!needsDeposit && deposit.data?.paid && deposit.data.paid_quota > 0 ? (
        <div className='text-muted-foreground flex items-center gap-1.5 text-[11px]'>
          <ShieldCheck className='size-3.5 text-emerald-600' />
          {t('Seller deposit paid')} · {formatQuota(deposit.data.paid_quota)}
        </div>
      ) : null}
      <div className='grid grid-cols-2 gap-2 sm:grid-cols-3 xl:grid-cols-6'>
        <MiniStat label={t('On shelf')} value={String(stat?.selling ?? 0)} />
        <MiniStat label={t('Pending review')} value={String(stat?.pending ?? 0)} />
        <MiniStat label={t('Rejected')} value={String(stat?.rejected ?? 0)} />
        <MiniStat label={t('Paid orders')} value={String(stat?.paid_orders ?? 0)} />
        <MiniStat label={t('My income')} value={formatQuota(stat?.income ?? 0)} />
        <MiniStat
          label={t('Commission')}
          value={`${stat?.commission_pct ?? 0}%`}
          hint={formatQuota(stat?.commission ?? 0)}
        />
      </div>

      <div className='flex flex-wrap items-center gap-2'>
        <span className='text-muted-foreground text-[11px]'>
          {t('Submitted products are reviewed by admin before going on sale')}
        </span>
        <div className='ml-auto flex items-center gap-2'>
          <Button variant='ghost' size='icon' className='size-7' onClick={() => void invalidate()}>
            <RefreshCw className='size-3.5' />
          </Button>
          <Button size='sm' className='gap-1.5' onClick={openNew} disabled={rows.length >= limit}>
            <Plus className='size-3.5' />
            {t('New product')}
            <span className='text-muted-foreground ml-1 font-mono text-[10px]'>
              {rows.length}/{limit}
            </span>
          </Button>
        </div>
      </div>

      {rows.length === 0 ? (
        <div className='text-muted-foreground flex flex-col items-center gap-2 rounded-lg border border-dashed px-4 py-16 text-center text-xs'>
          <PackagePlus className='size-8 opacity-40' />
          {t('You have not submitted any product yet')}
        </div>
      ) : (
        <div className='grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-3'>
          {rows.map((row, index) => (
            <div
              key={row.id}
              style={{ animationDelay: `${Math.min(index, 8) * 40}ms` }}
              className='market-card-enter bg-card hover:border-primary/40 flex flex-col gap-2 overflow-hidden rounded-lg border transition-all duration-200 hover:-translate-y-0.5 hover:shadow-lg'
            >
              <div className='bg-muted relative aspect-[16/9] overflow-hidden'>
                {row.cover_url ? (
                  <img src={row.cover_url} alt='' className='size-full object-cover' />
                ) : (
                  <div className='text-muted-foreground/50 flex size-full items-center justify-center text-[10px]'>
                    {t('No cover')}
                  </div>
                )}
                <div className='absolute top-1.5 left-1.5 flex flex-wrap gap-1'>
                  {auditBadge(row.audit_status, row.audit_note, t)}
                  {row.status === 1 ? (
                    <Badge variant='secondary' className='text-[10px]'>
                      {t('On shelf')}
                    </Badge>
                  ) : null}
                  {row.force_off === 1 ? (
                    <Badge variant='destructive' className='text-[10px]'>
                      {t('Offline by admin')}
                    </Badge>
                  ) : null}
                </div>
              </div>
              <div className='flex flex-1 flex-col gap-1.5 px-3 pb-3'>
                <div className='truncate text-sm font-medium'>{row.name}</div>
                <div className='text-muted-foreground flex items-center justify-between text-[11px]'>
                  <span className='font-mono'>{formatQuota(row.price_quota)}</span>
                  <span>
                    {t('Remaining {{n}}', { n: row.remain })} · {t('Sold {{n}}', { n: row.sold })}
                  </span>
                </div>
                {row.audit_status === 2 && row.audit_note ? (
                  <div className='text-[10px] text-red-500'>{row.audit_note}</div>
                ) : null}
                <div className='mt-1 flex items-center gap-1'>
                  <Button
                    variant='outline'
                    size='sm'
                    className='h-7 flex-1 gap-1 text-[11px]'
                    onClick={() => void openEdit(row.id)}
                    disabled={loadingEdit}
                  >
                    {loadingEdit ? <Loader2 className='size-3 animate-spin' /> : <Pencil className='size-3' />}
                    {t('Edit')}
                  </Button>
                  {row.deliver_type === 'text' && row.stock_mode === 'pool' ? (
                    <Button
                      variant='outline'
                      size='icon'
                      className='size-7'
                      onClick={() => {
                        setStockTarget(row)
                        setStockText('')
                      }}
                    >
                      <KeyRound className='size-3.5' />
                    </Button>
                  ) : null}
                  <Button
                    variant='outline'
                    size='icon'
                    className='size-7'
                    onClick={() => void viewTest(row)}
                  >
                    <Eye className='size-3.5' />
                  </Button>
                  <Button
                    variant='outline'
                    size='icon'
                    className='size-7'
                    title={row.force_off === 1 && row.status !== 1 ? t('Offline by admin') : t('On shelf')}
                    onClick={() => void toggle(row)}
                    disabled={row.audit_status !== 1}
                  >
                    <RefreshCw className='size-3.5' />
                  </Button>
                  <Button
                    variant='outline'
                    size='icon'
                    className='size-7'
                    onClick={() => void remove(row)}
                  >
                    <Trash2 className='size-3.5' />
                  </Button>
                </div>
              </div>
            </div>
          ))}
        </div>
      )}

      <ProductEditor
        open={editorOpen}
        product={editing}
        sellerMode
        onOpenChange={setEditorOpen}
        onSaved={() => void invalidate()}
      />

      <Dialog open={Boolean(stockTarget)} onOpenChange={(v) => !v && setStockTarget(null)}>
        <DialogContent className='sm:max-w-md'>
          <DialogHeader>
            <DialogTitle className='text-base'>
              {stockTarget?.name} · {t('Stock')}
            </DialogTitle>
            <DialogDescription className='text-xs'>
              {t('On hand')}: {stockTarget?.remain ?? 0} · {t('One code per line')}
            </DialogDescription>
          </DialogHeader>
          <Textarea
            value={stockText}
            onChange={(e) => setStockText(e.target.value)}
            className='min-h-[140px] font-mono text-xs'
            placeholder={t('One code per line')}
          />
          <DialogFooter className='gap-2'>
            <Button variant='outline' onClick={() => setStockTarget(null)}>
              {t('Cancel')}
            </Button>
            <Button onClick={() => void submitStock()} disabled={stockBusy} className='gap-1.5'>
              {stockBusy ? <Loader2 className='size-4 animate-spin' /> : <PackagePlus className='size-4' />}
              {t('Import stock')}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={Boolean(testView)} onOpenChange={(v) => !v && setTestView(null)}>
        <DialogContent className='sm:max-w-md'>
          <DialogHeader>
            <DialogTitle className='text-base'>
              {testView?.name} · {t('Test card code')}
            </DialogTitle>
            <DialogDescription className='text-xs'>
              {t('Only you and the admin reviewer can see this')}
            </DialogDescription>
          </DialogHeader>
          <div className='bg-muted/40 rounded-md border px-3 py-2'>
            <span className={cn('font-mono text-xs break-all whitespace-pre-wrap')}>
              {testView?.content}
            </span>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  )
}
