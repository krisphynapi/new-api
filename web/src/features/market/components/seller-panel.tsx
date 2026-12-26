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
  ArrowDownToLine,
  ArrowUpFromLine,
  Clock3,
  Eye,
  Loader2,
  PackagePlus,
  Percent,
  Pencil,
  Plus,
  RefreshCw,
  ShieldCheck,
  ShoppingBag,
  Store,
  Trash2,
  TriangleAlert,
  Wallet,
} from 'lucide-react'
import { useState, type ReactNode } from 'react'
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
import { useAuthStore } from '@/stores/auth-store'

import {
  deleteSellerProduct,
  getSellerProductDetail,
  getSellerPreviewProduct,
  paySellerDeposit,
  useMarketSellerDeposit,
  importSellerStock,
  setSellerProductStatus,
  useInvalidateMarket,
  useMarketProducts,
  useMarketSellerProducts,
  useMarketSellerStats,
  useMarketInboxSummary,
  type MarketAdminProduct,
  type MarketProduct,
  type MarketSellerProduct,
} from '../api'
import { grass } from '../format'
import { ProductDetailPage } from './product-detail'
import { ProductEditor } from './product-editor'
import { RestockRequestsPanel } from './restock-requests-panel'
import { SellerAfterSalePanel } from './seller-after-sale-panel'

function auditBadge(status: number, note: string, t: (key: string) => string) {
  if (status === 0)
    return (
      <Badge
        variant='outline'
        className='rounded-sm border-amber-500/60 text-[10px] text-amber-600'
      >
        {t('Pending review')}
      </Badge>
    )
  if (status === 2)
    return (
      <Badge
        variant='destructive'
        className='rounded-sm text-[10px]'
        title={note}
      >
        {t('Rejected')}
      </Badge>
    )
  return <Badge className='rounded-sm text-[10px]'>{t('Approved')}</Badge>
}

function MiniStat(props: {
  label: string
  value: string
  hint?: string
  icon?: ReactNode
  tone?: string
}) {
  return (
    <div className='bg-card flex min-w-0 items-center gap-2.5 px-3 py-2.5'>
      {props.icon ? (
        <span
          className={`flex size-7 shrink-0 items-center justify-center rounded-sm ${props.tone ?? 'bg-primary/10 text-primary'}`}
        >
          {props.icon}
        </span>
      ) : null}
      <div className='flex min-w-0 flex-col gap-0.5'>
        <span className='text-muted-foreground text-[10px]'>{props.label}</span>
        <span className='truncate font-mono text-sm font-semibold'>
          {props.value}
        </span>
        {props.hint ? (
          <span className='text-muted-foreground truncate text-[10px]'>
            {props.hint}
          </span>
        ) : null}
      </div>
    </div>
  )
}

export function SellerPanel(props: { onOpenAdmin?: () => void } = {}) {
  const { t } = useTranslation()
  const user = useAuthStore((state) => state.auth.user)
  const isAdmin = (user?.role ?? 0) >= 10
  const allProducts = useMarketProducts({})
  const officialProducts = (allProducts.data ?? []).filter(
    (product) => product.is_official
  )
  const invalidate = useInvalidateMarket()
  const products = useMarketSellerProducts(true)
  const officialQuery = useMarketProducts({})
  const stats = useMarketSellerStats(true)
  const deposit = useMarketSellerDeposit(true)
  const depositAmount = deposit.data?.amount ?? 0
  const needsDeposit = depositAmount > 0 && !deposit.data?.paid
  const [depositing, setDepositing] = useState(false)

  const [editorOpen, setEditorOpen] = useState(false)
  const [editing, setEditing] = useState<MarketAdminProduct | null>(null)
  const [loadingEdit, setLoadingEdit] = useState(false)
  const [stockTarget, setStockTarget] = useState<MarketSellerProduct | null>(
    null
  )
  const [stockText, setStockText] = useState('')
  const [stockBusy, setStockBusy] = useState(false)
  const [deleteTarget, setDeleteTarget] = useState<MarketSellerProduct | null>(
    null
  )
  const [deleteBusy, setDeleteBusy] = useState(false)
  const inbox = useMarketInboxSummary(Boolean(user))
  const sellerUnread = inbox.data?.seller ?? 0
  const [section, setSection] = useState<
    'products' | 'after-sales' | 'restock'
  >('products')
  const [previewProduct, setPreviewProduct] = useState<MarketProduct | null>(
    null
  )
  const [previewBusy, setPreviewBusy] = useState(false)

  const rows = products.data?.items ?? []
  const officialRows = (officialQuery.data ?? []).filter((p) => p.is_official)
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
      toast.error(
        error instanceof Error ? error.message : t('Operation failed')
      )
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
      toast.error(
        error instanceof Error ? error.message : t('Operation failed')
      )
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
      toast.error(
        error instanceof Error ? error.message : t('Operation failed')
      )
    }
  }

  const confirmRemove = async () => {
    if (!deleteTarget) return
    setDeleteBusy(true)
    try {
      await deleteSellerProduct(deleteTarget.id)
      toast.success(t('Deleted'))
      setDeleteTarget(null)
      void invalidate()
    } catch (error) {
      toast.error(
        error instanceof Error ? error.message : t('Operation failed')
      )
    } finally {
      setDeleteBusy(false)
    }
  }

  const openPreview = async (row: MarketSellerProduct) => {
    setPreviewBusy(true)
    try {
      setPreviewProduct(await getSellerPreviewProduct(row.id))
    } catch (error) {
      toast.error(
        error instanceof Error ? error.message : t('Operation failed')
      )
    } finally {
      setPreviewBusy(false)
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
      <div className='text-muted-foreground rounded-md border border-dashed px-4 py-16 text-center text-xs'>
        {t('Loading...')}
      </div>
    )
  }

  return (
    <div className='flex flex-col gap-3'>
      {isAdmin && officialProducts.length > 0 ? (
        <div className='bg-card flex flex-col gap-2 rounded-md border p-3'>
          <div className='flex flex-wrap items-center gap-2'>
            <span className='text-xs font-medium'>
              {t('Official products')} ({officialProducts.length})
            </span>
            <Badge variant='outline' className='rounded-sm text-[10px]'>
              {t('Read-only here · manage in Admin → Products')}
            </Badge>
            {props.onOpenAdmin ? (
              <Button
                variant='outline'
                size='sm'
                className='ml-auto h-7 text-[11px]'
                onClick={props.onOpenAdmin}
              >
                {t('Go to Admin')}
              </Button>
            ) : null}
          </div>
          <div className='flex flex-wrap gap-1.5'>
            {officialProducts.slice(0, 12).map((product) => (
              <span
                key={product.id}
                className='bg-muted/50 max-w-full truncate rounded-sm border px-2 py-0.5 text-[10px]'
                title={product.name}
              >
                #{product.id} {product.name}
              </span>
            ))}
            {officialProducts.length > 12 ? (
              <span className='text-muted-foreground px-1 py-0.5 text-[10px]'>
                +{officialProducts.length - 12}
              </span>
            ) : null}
          </div>
        </div>
      ) : null}

      {needsDeposit ? (
        <div className='flex flex-wrap items-center gap-3 rounded-md border border-amber-500/40 bg-amber-500/5 px-3 py-2.5'>
          <ShieldCheck className='size-4 shrink-0 text-amber-600' />
          <div className='flex min-w-0 flex-col gap-0.5'>
            <span className='text-xs font-medium'>
              {t('Seller deposit required')}
            </span>
            <span className='text-muted-foreground text-[11px]'>
              {t('One-time seller deposit (≈ ¥5), non-refundable')}
            </span>
          </div>
          <div className='ml-auto flex items-center gap-2'>
            <span className='font-mono text-sm font-semibold'>
              {grass(depositAmount)}
            </span>
            <Button
              size='sm'
              className='gap-1.5'
              disabled={depositing}
              onClick={() => void payDeposit()}
            >
              {depositing ? (
                <Loader2 className='size-3.5 animate-spin' />
              ) : null}
              {t('Pay deposit')}
            </Button>
          </div>
        </div>
      ) : null}
      {!needsDeposit && deposit.data?.paid && deposit.data.paid_quota > 0 ? (
        <div className='text-muted-foreground flex items-center gap-1.5 text-[11px]'>
          <ShieldCheck className='size-3.5 text-emerald-600' />
          {t('Seller deposit paid')} · {grass(deposit.data.paid_quota)}
        </div>
      ) : null}
      <div className='bg-border overflow-hidden rounded-md border'>
        <div className='grid grid-cols-2 gap-px sm:grid-cols-3 xl:grid-cols-6'>
          <MiniStat
            label={t('On shelf')}
            value={String(stat?.selling ?? 0)}
            icon={<Store className='size-4' />}
            tone='bg-sky-500/10 text-sky-600'
          />
          <MiniStat
            label={t('Pending review')}
            value={String(stat?.pending ?? 0)}
            icon={<Clock3 className='size-4' />}
            tone='bg-amber-500/10 text-amber-600'
          />
          <MiniStat
            label={t('Rejected')}
            value={String(stat?.rejected ?? 0)}
            icon={<TriangleAlert className='size-4' />}
            tone='bg-rose-500/10 text-rose-600'
          />
          <MiniStat
            label={t('Paid orders')}
            value={String(stat?.paid_orders ?? 0)}
            icon={<ShoppingBag className='size-4' />}
            tone='bg-violet-500/10 text-violet-600'
          />
          <MiniStat
            label={t('My income')}
            value={grass(stat?.income ?? 0)}
            icon={<Wallet className='size-4' />}
            tone='bg-emerald-500/10 text-emerald-600'
          />
          <MiniStat
            label={t('Commission')}
            value={`${stat?.commission_pct ?? 0}%`}
            hint={grass(stat?.commission ?? 0)}
            icon={<Percent className='size-4' />}
            tone='bg-slate-500/10 text-slate-600'
          />
        </div>
      </div>

      <div className='flex w-full items-center gap-5 overflow-x-auto border-b'>
        {(
          [
            ['products', t('My products')],
            ['after-sales', t('After-sales')],
            ['restock', t('Restock requests')],
          ] as const
        ).map(([value, label]) => (
          <button
            key={value}
            type='button'
            onClick={() => setSection(value)}
            className={cn(
              'relative -mb-px shrink-0 border-b-2 border-transparent pb-2 text-xs whitespace-nowrap transition-colors',
              section === value
                ? 'border-foreground text-foreground font-medium'
                : 'text-muted-foreground hover:text-foreground'
            )}
          >
            {label}
            {value !== 'products' && sellerUnread > 0 ? (
              <span className='text-muted-foreground ml-0.5 font-mono text-[10px] font-normal tabular-nums'>
                ({sellerUnread > 99 ? '99+' : sellerUnread})
              </span>
            ) : null}
          </button>
        ))}
      </div>

      {section === 'after-sales' ? <SellerAfterSalePanel /> : null}
      {section === 'restock' ? <RestockRequestsPanel mode='seller' /> : null}

      {section === 'products' ? (
        <>
          <div className='flex flex-wrap items-center gap-2'>
            <span className='text-muted-foreground text-[11px]'>
              {t(
                'Submitted products are reviewed by admin before going on sale'
              )}
            </span>
            <div className='ml-auto flex items-center gap-2'>
              <Button
                variant='ghost'
                size='icon'
                className='size-7'
                onClick={() => void invalidate()}
              >
                <RefreshCw className='size-3.5' />
              </Button>
              <Button
                size='sm'
                className='gap-1.5'
                onClick={openNew}
                disabled={rows.length >= limit}
              >
                <Plus className='size-3.5' />
                {t('New product')}
                <span className='text-muted-foreground ml-1 font-mono text-[10px]'>
                  {rows.length}/{limit}
                </span>
              </Button>
            </div>
          </div>

          {rows.length === 0 ? (
            <div className='text-muted-foreground flex flex-col items-center gap-2 rounded-md border border-dashed px-4 py-16 text-center text-xs'>
              <PackagePlus className='size-8 opacity-40' />
              {t('You have not submitted any product yet')}
            </div>
          ) : (
            <div className='bg-card divide-border divide-y overflow-hidden rounded-md border'>
              {rows.map((row) => (
                <div
                  key={row.id}
                  className='flex flex-col gap-3 px-3 py-3 sm:flex-row sm:items-start sm:gap-4'
                >
                  <div className='bg-muted relative aspect-[4/3] w-20 shrink-0 overflow-hidden rounded-sm border sm:w-24'>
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

                  <div className='flex min-w-0 flex-1 flex-col gap-2'>
                    <div className='flex flex-wrap items-start justify-between gap-x-3 gap-y-1.5'>
                      <div className='min-w-0'>
                        <div className='text-sm font-medium [overflow-wrap:anywhere]'>
                          {row.name}
                        </div>
                        <div className='text-muted-foreground mt-1 flex flex-wrap items-center gap-x-2.5 gap-y-0.5 text-[11px] tabular-nums'>
                          <span className='text-primary font-mono font-medium'>
                            {grass(row.price_quota)}
                          </span>
                          <span>{t('Remaining {{n}}', { n: row.remain })}</span>
                          <span>{t('Sold {{n}}', { n: row.sold })}</span>
                        </div>
                      </div>
                      <div className='flex shrink-0 flex-wrap items-center gap-1'>
                        {auditBadge(row.audit_status, row.audit_note, t)}
                        {row.pending_patch ? (
                          <Badge
                            variant='outline'
                            className='rounded-sm border-amber-500/60 text-[10px] text-amber-600'
                          >
                            {t('Change pending review')}
                          </Badge>
                        ) : null}
                        {row.status === 1 ? (
                          <Badge
                            variant='secondary'
                            className='rounded-sm text-[10px]'
                          >
                            {t('On shelf')}
                          </Badge>
                        ) : null}
                        {row.force_off === 1 ? (
                          <Badge
                            variant='destructive'
                            className='rounded-sm text-[10px]'
                          >
                            {t('Offline by admin')}
                          </Badge>
                        ) : null}
                      </div>
                    </div>

                    {row.audit_status === 2 && row.audit_note ? (
                      <div className='text-[11px] text-red-500'>
                        {row.audit_note}
                      </div>
                    ) : null}

                    <div className='flex flex-wrap gap-1.5'>
                      <Button
                        variant='outline'
                        size='sm'
                        className='h-7 gap-1 px-2 text-[11px]'
                        onClick={() => void openEdit(row.id)}
                        disabled={loadingEdit}
                      >
                        {loadingEdit ? (
                          <Loader2 className='size-3 animate-spin' />
                        ) : (
                          <Pencil className='size-3' />
                        )}
                        {t('Edit')}
                      </Button>
                      <Button
                        variant='outline'
                        size='sm'
                        className='h-7 gap-1 px-2 text-[11px]'
                        disabled={
                          row.deliver_type !== 'text' ||
                          row.stock_mode !== 'pool'
                        }
                        title={
                          row.deliver_type !== 'text' ||
                          row.stock_mode !== 'pool'
                            ? t('This product has no card stock to refill')
                            : undefined
                        }
                        onClick={() => {
                          setStockTarget(row)
                          setStockText('')
                        }}
                      >
                        <PackagePlus className='size-3' />
                        {t('Restock')}
                      </Button>
                      <Button
                        variant='outline'
                        size='sm'
                        className='h-7 gap-1 px-2 text-[11px]'
                        title={
                          row.force_off === 1 && row.status !== 1
                            ? t('Offline by admin')
                            : undefined
                        }
                        disabled={row.audit_status !== 1}
                        onClick={() => void toggle(row)}
                      >
                        {row.status === 1 ? (
                          <ArrowDownToLine className='size-3' />
                        ) : (
                          <ArrowUpFromLine className='size-3' />
                        )}
                        {row.status === 1 ? t('Off shelf') : t('On shelf')}
                      </Button>
                      <Button
                        variant='outline'
                        size='sm'
                        className='h-7 gap-1 px-2 text-[11px]'
                        disabled={previewBusy}
                        onClick={() => void openPreview(row)}
                      >
                        {previewBusy ? (
                          <Loader2 className='size-3 animate-spin' />
                        ) : (
                          <Eye className='size-3' />
                        )}
                        {t('Preview')}
                      </Button>
                      <Button
                        variant='outline'
                        size='sm'
                        className='text-destructive hover:text-destructive h-7 gap-1 px-2 text-[11px]'
                        onClick={() => setDeleteTarget(row)}
                      >
                        <Trash2 className='size-3' />
                        {t('Delete')}
                      </Button>
                    </div>
                  </div>
                </div>
              ))}
            </div>
          )}

          {officialRows.length > 0 ? (
            <div className='flex flex-col gap-2'>
              <div className='flex flex-wrap items-center gap-2'>
                <span className='bg-primary/10 text-primary flex size-7 items-center justify-center rounded-md'>
                  <Store className='size-3.5' />
                </span>
                <div className='text-sm font-semibold'>
                  {t('Official products (platform managed)')}
                </div>
                <Badge
                  variant='secondary'
                  className='rounded-sm text-[10px] font-normal'
                >
                  {officialRows.length}
                </Badge>
                <span className='text-muted-foreground ml-auto text-[11px]'>
                  {t(
                    'These products belong to the platform; manage them in Admin'
                  )}
                </span>
                {props.onOpenAdmin ? (
                  <Button
                    variant='outline'
                    size='sm'
                    className='h-7 gap-1 px-2 text-[11px]'
                    onClick={props.onOpenAdmin}
                  >
                    {t('Go to admin')}
                  </Button>
                ) : null}
              </div>
              <div className='grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-3'>
                {officialRows.map((row) => (
                  <div
                    key={row.id}
                    className='bg-card flex gap-2 overflow-hidden rounded-md border p-2'
                  >
                    <div className='bg-muted relative aspect-square w-16 shrink-0 overflow-hidden rounded-md'>
                      {row.cover_url ? (
                        <img
                          src={row.cover_url}
                          alt=''
                          className='size-full object-cover'
                        />
                      ) : null}
                    </div>
                    <div className='min-w-0 flex-1'>
                      <div className='truncate text-xs font-medium'>
                        {row.name}
                      </div>
                      <div className='text-muted-foreground mt-0.5 flex items-center gap-1.5 text-[10px]'>
                        <span className='font-mono'>
                          {grass(row.price_quota)}
                        </span>
                        <span>·</span>
                        <span>
                          {t('Remaining {{n}}', { n: row.remain })} ·{' '}
                          {t('Sold {{n}}', { n: row.sold })}
                        </span>
                      </div>
                      <div className='mt-1 flex items-center gap-1'>
                        <Badge
                          variant='outline'
                          className='rounded-sm text-[10px]'
                        >
                          {t('Official')}
                        </Badge>
                        {row.status === 1 ? (
                          <Badge
                            variant='secondary'
                            className='rounded-sm text-[10px]'
                          >
                            {t('On shelf')}
                          </Badge>
                        ) : null}
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          ) : null}

          <ProductEditor
            open={editorOpen}
            product={editing}
            sellerMode
            onOpenChange={setEditorOpen}
            onSaved={() => void invalidate()}
          />
        </>
      ) : null}

      <Dialog
        open={Boolean(stockTarget)}
        onOpenChange={(v) => !v && setStockTarget(null)}
      >
        <DialogContent className='sm:max-w-md'>
          <DialogHeader>
            <DialogTitle className='text-base'>
              {stockTarget?.name} · {t('Stock')}
            </DialogTitle>
            <DialogDescription className='text-xs'>
              {t('On hand')}: {stockTarget?.remain ?? 0} ·{' '}
              {t('One code per line')}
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
            <Button
              onClick={() => void submitStock()}
              disabled={stockBusy}
              className='gap-1.5'
            >
              {stockBusy ? (
                <Loader2 className='size-4 animate-spin' />
              ) : (
                <PackagePlus className='size-4' />
              )}
              {t('Import stock')}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog
        open={Boolean(deleteTarget)}
        onOpenChange={(v) => {
          if (!v && !deleteBusy) setDeleteTarget(null)
        }}
      >
        <DialogContent className='sm:max-w-md'>
          <DialogHeader>
            <DialogTitle className='flex items-center gap-2 text-base'>
              <TriangleAlert className='text-destructive size-4' />
              {t('Delete product')}
            </DialogTitle>
            <DialogDescription className='text-xs'>
              {deleteTarget?.name}
            </DialogDescription>
          </DialogHeader>
          <div className='border-destructive/30 bg-destructive/5 text-foreground rounded-md border px-3 py-2 text-xs leading-relaxed'>
            {t(
              'Deleting removes the product and its remaining stock. Paid orders are not affected. This cannot be undone.'
            )}
          </div>
          <DialogFooter className='gap-2'>
            <Button
              variant='outline'
              onClick={() => setDeleteTarget(null)}
              disabled={deleteBusy}
            >
              {t('Cancel')}
            </Button>
            <Button
              variant='destructive'
              className='gap-1.5'
              onClick={() => void confirmRemove()}
              disabled={deleteBusy}
            >
              {deleteBusy ? (
                <Loader2 className='size-4 animate-spin' />
              ) : (
                <Trash2 className='size-4' />
              )}
              {t('Delete')}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog
        open={Boolean(previewProduct)}
        onOpenChange={(v) => {
          if (!v) setPreviewProduct(null)
        }}
      >
        <DialogContent className='flex h-[90svh] max-h-[90svh] w-[calc(100vw-1rem)] max-w-3xl flex-col gap-0 overflow-hidden p-0'>
          {previewProduct ? (
            <>
              <DialogTitle className='sr-only'>
                {previewProduct.name}
              </DialogTitle>
              <div className='flex min-h-0 flex-1 flex-col pt-9'>
                <ProductDetailPage
                  productId={previewProduct.id}
                  previewProduct={previewProduct}
                  onBack={() => setPreviewProduct(null)}
                />
              </div>
            </>
          ) : null}
        </DialogContent>
      </Dialog>
    </div>
  )
}
