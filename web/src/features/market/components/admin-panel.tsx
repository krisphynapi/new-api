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
  Boxes,
  Eye,
  Loader2,
  Pencil,
  Plus,
  RefreshCw,
  Search,
  ShieldCheck,
  Trash2,
  TriangleAlert,
  Undo2,
} from 'lucide-react'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { ConfirmDialog } from '@/components/confirm-dialog'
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
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import { toIntlLocale } from '@/i18n/languages'
import { hasPermission } from '@/lib/admin-permissions'
import { useAuthStore } from '@/stores/auth-store'

import {
  createMarketLedgerEntry,
  deleteMarketLedgerEntry,
  deleteMarketProduct,
  getAdminPreviewProduct,
  refundMarketOrder,
  resendMarketOrder,
  revealMarketOrderContent,
  setMarketProductStatus,
  useInvalidateMarket,
  setMarketCommission,
  setMarketDeposit,
  useMarketAdminDeposit,
  useMarketAdminOrders,
  useMarketAdminProducts,
  useMarketLedger,
  useMarketLogs,
  useMarketStats,
  type MarketAdminProduct,
  type MarketOrder,
  type MarketProduct,
} from '../api'
import { grass, grassAmount, quotaFromGrass } from '../format'
import { getOrderFinancials } from '../order-financials'
import { AfterSaleAdminPanel } from './after-sale-admin-panel'
import { AuditPanel } from './audit-panel'
import { ProductDetailPage } from './product-detail'
import { ProductEditor } from './product-editor'
import { RestockRequestsPanel } from './restock-requests-panel'
import { SalesTrendChart } from './sales-chart'
import { StockManagerDialog } from './stock-manager'

function StatPill(props: { label: string; value: string; hint?: string }) {
  return (
    <div className='bg-card flex min-w-0 flex-col gap-0.5 px-3 py-2.5'>
      <span className='text-muted-foreground text-[10px]'>{props.label}</span>
      <span className='truncate font-mono text-sm font-semibold'>
        {props.value}
      </span>
      {props.hint ? (
        <span className='text-muted-foreground text-[10px]'>{props.hint}</span>
      ) : null}
    </div>
  )
}

type OrderAction = { kind: 'refund' | 'resend'; order: MarketOrder } | null

function OrderActionDialog(props: {
  action: OrderAction
  onClose: () => void
  onDone: () => void
}) {
  const { t } = useTranslation()
  const [reason, setReason] = useState('')
  const [busy, setBusy] = useState(false)

  const submit = async () => {
    if (!props.action) return
    if (!reason.trim()) {
      toast.error(t('Reason is required'))
      return
    }
    setBusy(true)
    try {
      if (props.action.kind === 'refund') {
        await refundMarketOrder(props.action.order.id, reason.trim())
      } else {
        await resendMarketOrder(props.action.order.id, reason.trim())
      }
      toast.success(t('Done'))
      setReason('')
      props.onDone()
      props.onClose()
    } catch (error) {
      toast.error(
        error instanceof Error ? error.message : t('Operation failed')
      )
    } finally {
      setBusy(false)
    }
  }

  return (
    <Dialog
      open={Boolean(props.action)}
      onOpenChange={(v) => !v && props.onClose()}
    >
      <DialogContent className='sm:max-w-md'>
        <DialogHeader>
          <DialogTitle className='text-base'>
            {props.action?.kind === 'refund'
              ? t('Refund order')
              : t('Resend order')}
          </DialogTitle>
          <DialogDescription className='font-mono text-xs'>
            {props.action?.order.trade_no}
          </DialogDescription>
        </DialogHeader>
        <div className='flex flex-col gap-2'>
          <span className='text-muted-foreground text-[11px]'>
            {props.action?.kind === 'refund'
              ? t(
                  'Quota goes back to the buyer and delivered content is revoked'
                )
              : t('Delivered content is revoked and reserved again')}
          </span>
          <Textarea
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            className='min-h-[72px] text-xs'
            placeholder={t('Reason (required, written to audit log)')}
          />
        </div>
        <DialogFooter className='gap-2'>
          <Button variant='outline' onClick={props.onClose}>
            {t('Cancel')}
          </Button>
          <Button
            onClick={() => void submit()}
            disabled={busy}
            className='gap-1.5'
          >
            {busy ? <Loader2 className='size-4 animate-spin' /> : null}
            {t('Confirm')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

function ContentDialog(props: { orderId: number | null; onClose: () => void }) {
  const { t } = useTranslation()
  const [busy, setBusy] = useState(false)
  const [items, setItems] = useState<Array<{ id: number; content: string }>>([])
  const [loaded, setLoaded] = useState(false)

  const load = async (orderId: number) => {
    setBusy(true)
    try {
      const res = await revealMarketOrderContent(orderId)
      setItems(res.items)
      setLoaded(true)
    } catch (error) {
      toast.error(error instanceof Error ? error.message : t('Reveal failed'))
    } finally {
      setBusy(false)
    }
  }

  return (
    <Dialog
      open={(props.orderId ?? 0) > 0}
      onOpenChange={(v) => {
        if (!v) {
          setItems([])
          setLoaded(false)
          props.onClose()
        }
      }}
    >
      <DialogContent className='sm:max-w-xl'>
        <DialogHeader>
          <DialogTitle className='text-base'>
            {t('Delivered content')}
          </DialogTitle>
          <DialogDescription className='text-xs'>
            {t('Every reveal is audited')}
          </DialogDescription>
        </DialogHeader>
        {!loaded ? (
          <Button
            className='gap-1.5'
            disabled={busy || !props.orderId}
            onClick={() => props.orderId && void load(props.orderId)}
          >
            {busy ? (
              <Loader2 className='size-4 animate-spin' />
            ) : (
              <Eye className='size-4' />
            )}
            {t('Reveal')}
          </Button>
        ) : (
          <div className='flex max-h-[50vh] flex-col gap-2 overflow-y-auto'>
            {items.map((item) => (
              <div
                key={item.id}
                className='bg-muted/40 rounded-md border px-2.5 py-2'
              >
                <span className='font-mono text-xs break-all whitespace-pre-wrap'>
                  {item.content}
                </span>
              </div>
            ))}
          </div>
        )}
      </DialogContent>
    </Dialog>
  )
}

function OrderStatusBadge(props: { status: number }) {
  const { t } = useTranslation()
  if (props.status === 1) {
    return (
      <Badge className='rounded-sm bg-emerald-500/10 text-[10px] font-normal text-emerald-600 hover:bg-emerald-500/10'>
        {t('Paid')}
      </Badge>
    )
  }
  if (props.status === 2) {
    return (
      <Badge variant='secondary' className='rounded-sm text-[10px] font-normal'>
        {t('Refunded')}
      </Badge>
    )
  }
  return (
    <Badge variant='outline' className='rounded-sm text-[10px] font-normal'>
      {t('Closed')}
    </Badge>
  )
}

/** 官方/卖家 + 测试单标记：商品名里带 test / 测试 的按测试单标黄。 */
function OrderKindBadges(props: { order: MarketOrder }) {
  const { t } = useTranslation()
  const official = (props.order.seller_user_id ?? 0) <= 0
  const test = /(^|[^a-z])test([^a-z]|$)|测试/i.test(props.order.product_name)
  return (
    <span className='inline-flex flex-wrap items-center gap-1'>
      <Badge variant='outline' className='rounded-sm text-[10px] font-normal'>
        {official ? t('Official product') : t('Seller')}
      </Badge>
      {test ? (
        <Badge className='rounded-sm bg-amber-500/15 text-[10px] font-normal text-amber-600 hover:bg-amber-500/15'>
          {t('Test order')}
        </Badge>
      ) : (
        <Badge className='rounded-sm bg-emerald-500/15 text-[10px] font-normal text-emerald-600 hover:bg-emerald-500/15'>
          {t('Live order')}
        </Badge>
      )}
    </span>
  )
}

function OrderActions(props: {
  order: MarketOrder
  canReveal: boolean
  canWrite: boolean
  onReveal: () => void
  onResend: () => void
  onRefund: () => void
}) {
  const { t } = useTranslation()
  const paid = props.order.status === 1
  return (
    <div className='flex flex-wrap items-center gap-1'>
      {props.canReveal ? (
        <Button
          variant='outline'
          size='sm'
          className='h-7 gap-1 px-2 text-[11px]'
          title={t('View the code delivered for this order')}
          onClick={props.onReveal}
        >
          <Eye className='size-3.5' />
          {t('View code')}
        </Button>
      ) : null}
      {props.canWrite && paid ? (
        <>
          <Button
            variant='outline'
            size='sm'
            className='h-7 gap-1 px-2 text-[11px]'
            title={t('Void the old code and deliver a new one')}
            onClick={props.onResend}
          >
            <RefreshCw className='size-3.5' />
            {t('Resend')}
          </Button>
          <Button
            variant='outline'
            size='sm'
            className='text-destructive hover:text-destructive h-7 gap-1 px-2 text-[11px]'
            title={t('Refund the buyer and revoke the delivered code')}
            onClick={props.onRefund}
          >
            <Undo2 className='size-3.5' />
            {t('Refund')}
          </Button>
        </>
      ) : null}
    </div>
  )
}

export function AdminPanel() {
  const { t, i18n } = useTranslation()
  const user = useAuthStore((state) => state.auth.user)
  const canWrite = hasPermission(user, 'market', 'write')
  const canReveal = hasPermission(user, 'market', 'content_read')
  const invalidate = useInvalidateMarket()

  const [section, setSection] = useState<
    'products' | 'audits' | 'orders' | 'after-sales' | 'restock' | 'logs'
  >('products')
  const [editorOpen, setEditorOpen] = useState(false)
  const [editing, setEditing] = useState<MarketAdminProduct | null>(null)
  const [stockProduct, setStockProduct] = useState<MarketAdminProduct | null>(
    null
  )
  const [stockOpen, setStockOpen] = useState(false)
  const [deleteTarget, setDeleteTarget] = useState<MarketAdminProduct | null>(
    null
  )
  const [deleteBusy, setDeleteBusy] = useState(false)
  const [previewProduct, setPreviewProduct] = useState<MarketProduct | null>(
    null
  )
  const [previewBusy, setPreviewBusy] = useState(false)
  const [orderAction, setOrderAction] = useState<OrderAction>(null)
  const [revealOrder, setRevealOrder] = useState<number | null>(null)
  const [commissionOpen, setCommissionOpen] = useState(false)
  const [depositOpen, setDepositOpen] = useState(false)
  // 手动记账：录入弹窗 + 流水分页
  const [ledgerOpen, setLedgerOpen] = useState(false)
  const [ledgerDirection, setLedgerDirection] = useState(0)
  const [ledgerAmount, setLedgerAmount] = useState('')
  const [ledgerNote, setLedgerNote] = useState('')
  const [ledgerBusy, setLedgerBusy] = useState(false)
  const [ledgerPage, setLedgerPage] = useState(1)
  const [ledgerDeleteTarget, setLedgerDeleteTarget] = useState<number | null>(
    null
  )
  const [ledgerDeleting, setLedgerDeleting] = useState(false)
  const ledger = useMarketLedger(true, ledgerPage)
  const currentLedgerPage = ledger.data?.page ?? ledgerPage
  const ledgerItems = ledger.data?.items ?? []
  let ledgerViewState: 'error' | 'loading' | 'empty' | 'items' = 'items'
  if (ledger.isError) ledgerViewState = 'error'
  else if (ledger.isPending || !ledger.data) ledgerViewState = 'loading'
  else if (ledgerItems.length === 0) ledgerViewState = 'empty'
  const [depositValue, setDepositValue] = useState('')
  const [depositBusy, setDepositBusy] = useState(false)
  const depositSetting = useMarketAdminDeposit(true)
  const [commissionValue, setCommissionValue] = useState('')
  const [commissionBusy, setCommissionBusy] = useState(false)

  const stats = useMarketStats(true)
  const products = useMarketAdminProducts(true)
  const [keyword, setKeyword] = useState('')
  const [status, setStatus] = useState(0)
  const [page, setPage] = useState(1)
  const orders = useMarketAdminOrders({
    page,
    status,
    keyword,
    enabled: section === 'orders',
  })
  const logs = useMarketLogs(section === 'logs')

  const statsData = stats.data
  const productRows = products.data ?? []
  const orderRows = orders.data?.items ?? []
  const orderTotal = orders.data?.total ?? 0
  const pageSize = orders.data?.page_size ?? 20
  const pageCount = Math.max(1, Math.ceil(orderTotal / pageSize))
  const logRows = logs.data ?? []

  const openNew = () => {
    setEditing(null)
    setEditorOpen(true)
  }

  const toggleStatus = async (product: MarketAdminProduct) => {
    try {
      await setMarketProductStatus(product.id, product.status === 1 ? 0 : 1)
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
      await deleteMarketProduct(deleteTarget.id)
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

  const openPreview = async (product: MarketAdminProduct) => {
    setPreviewBusy(true)
    try {
      setPreviewProduct(await getAdminPreviewProduct(product.id))
    } catch (error) {
      toast.error(
        error instanceof Error ? error.message : t('Operation failed')
      )
    } finally {
      setPreviewBusy(false)
    }
  }

  const submitLedger = async () => {
    const amount = Number(ledgerAmount || 0)
    if (!(amount > 0)) {
      toast.error(t('Amount must be greater than 0'))
      return
    }
    const quota = quotaFromGrass(amount)
    if (!Number.isSafeInteger(quota) || quota <= 0) {
      toast.error(t('Invalid parameters'))
      return
    }
    setLedgerBusy(true)
    try {
      await createMarketLedgerEntry(ledgerDirection, quota, ledgerNote.trim())
      toast.success(t('Saved'))
      setLedgerOpen(false)
      setLedgerAmount('')
      setLedgerNote('')
      void invalidate()
    } catch (error) {
      toast.error(
        error instanceof Error ? error.message : t('Operation failed')
      )
    } finally {
      setLedgerBusy(false)
    }
  }

  const removeLedger = async () => {
    if (ledgerDeleteTarget === null) return
    setLedgerDeleting(true)
    try {
      await deleteMarketLedgerEntry(ledgerDeleteTarget)
      setLedgerDeleteTarget(null)
      toast.success(t('Deleted'))
      void invalidate()
    } catch (error) {
      toast.error(
        error instanceof Error ? error.message : t('Operation failed')
      )
    } finally {
      setLedgerDeleting(false)
    }
  }

  return (
    <div className='flex flex-col gap-3'>
      <div className='bg-border overflow-hidden rounded-md border'>
        <div className='grid grid-cols-2 gap-px sm:grid-cols-4 xl:grid-cols-9'>
          <StatPill
            label={t('Today orders')}
            value={String(statsData?.today_orders ?? 0)}
          />
          <StatPill
            label={t('Today revenue')}
            value={grass(statsData?.today_quota ?? 0)}
          />
          <StatPill
            label={t('Total orders')}
            value={String(statsData?.total_orders ?? 0)}
          />
          <StatPill
            label={t('Total revenue')}
            value={grass(statsData?.total_quota ?? 0)}
          />
          <StatPill
            label={t('Manual income')}
            value={statsData ? grass(statsData.manual_income_all) : '—'}
            hint={
              statsData
                ? `${t('Today')} ${grass(statsData.manual_income_today)}`
                : undefined
            }
          />
          <StatPill
            label={t('Manual expense')}
            value={statsData ? grass(statsData.manual_expense_all) : '—'}
            hint={
              statsData
                ? `${t('Today')} ${grass(statsData.manual_expense_today)}`
                : undefined
            }
          />
          <StatPill
            label={t('Platform commission')}
            value={grass(statsData?.commission_total ?? 0)}
          />
          <StatPill
            label={t('Seller payout')}
            value={grass(statsData?.seller_payout ?? 0)}
          />
          <StatPill
            label={t('Pending review')}
            value={String(statsData?.pending_audits ?? 0)}
            hint={`${t('Stock available')} ${String(statsData?.stock_available ?? 0)}`}
          />
        </div>
      </div>

      <div className='grid grid-cols-1 gap-3 lg:grid-cols-[1.5fr_1fr]'>
        <div className='bg-card rounded-md border p-3'>
          <SalesTrendChart data={statsData?.daily ?? []} />
        </div>
        <div className='bg-card flex flex-col gap-2 rounded-md border p-3'>
          <div className='flex items-center justify-between'>
            <span className='text-[11px] font-medium'>{t('Top products')}</span>
            <div className='flex items-center gap-1'>
              <button
                type='button'
                className='hover:bg-muted rounded-sm border px-2 py-0.5 text-[10px] transition-colors'
                onClick={() => {
                  setCommissionValue(String(statsData?.commission_pct ?? 10))
                  setCommissionOpen(true)
                }}
              >
                {t('Commission')} {statsData?.commission_pct ?? 0}%
              </button>
              <button
                type='button'
                className='hover:bg-muted flex items-center gap-1 rounded-sm border px-2 py-0.5 text-[10px] transition-colors'
                onClick={() => {
                  setDepositValue(
                    String(grassAmount(depositSetting.data?.amount ?? 0))
                  )
                  setDepositOpen(true)
                }}
              >
                <ShieldCheck className='size-3' />
                {t('Seller deposit')} {grass(depositSetting.data?.amount ?? 0)}
              </button>
            </div>
          </div>
          {(statsData?.top_products?.length ?? 0) === 0 ? (
            <span className='text-muted-foreground py-6 text-center text-[11px]'>
              {t('No sales yet')}
            </span>
          ) : (
            statsData?.top_products?.map((row, index) => {
              const max = Math.max(
                1,
                ...(statsData?.top_products ?? []).map((x) => x.amount)
              )
              return (
                <div key={row.id} className='flex flex-col gap-0.5'>
                  <div className='flex items-center justify-between text-[11px]'>
                    <span className='truncate'>
                      {index + 1}. {row.name}
                    </span>
                    <span className='text-muted-foreground shrink-0 font-mono text-[10px]'>
                      {grass(row.amount)} · ×{row.quantity}
                    </span>
                  </div>
                  <div className='bg-muted h-1 overflow-hidden rounded-sm'>
                    <div
                      className='bg-primary h-full rounded-sm transition-all duration-500'
                      style={{
                        width: `${Math.round((row.amount / max) * 100)}%`,
                      }}
                    />
                  </div>
                </div>
              )
            })
          )}
        </div>
      </div>

      <div className='bg-card flex flex-col gap-2 rounded-md border p-3'>
        <div className='flex items-center justify-between'>
          <span className='text-[11px] font-medium'>{t('Manual ledger')}</span>
          {canWrite ? (
            <Button
              size='sm'
              variant='outline'
              className='h-7 gap-1.5 text-[11px]'
              onClick={() => {
                setLedgerDirection(0)
                setLedgerAmount('')
                setLedgerNote('')
                setLedgerOpen(true)
              }}
            >
              <Plus className='size-3' />
              {t('Add entry')}
            </Button>
          ) : null}
        </div>
        {ledgerViewState === 'error' ? (
          <span className='text-muted-foreground py-3 text-center text-[11px]'>
            {t('Failed to load')}
          </span>
        ) : null}
        {ledgerViewState === 'loading' ? (
          <span className='text-muted-foreground py-3 text-center text-[11px]'>
            {t('Loading...')}
          </span>
        ) : null}
        {ledgerViewState === 'items' ? (
          <div className='divide-border divide-y'>
            {ledgerItems.map((entry) => (
              <div
                key={entry.id}
                className='flex items-center justify-between gap-2 py-2 text-[11px]'
              >
                <div className='flex min-w-0 flex-col'>
                  <span className='truncate'>
                    <span
                      className={
                        entry.direction === 0
                          ? 'text-emerald-600 dark:text-emerald-400'
                          : 'text-red-600 dark:text-red-400'
                      }
                    >
                      {entry.direction === 0 ? t('Income') : t('Expense')}
                    </span>
                    {entry.note ? ` · ${entry.note}` : ''}
                  </span>
                  <span className='text-muted-foreground text-[10px]'>
                    {new Date(entry.created_at * 1000).toLocaleString(
                      toIntlLocale(i18n.resolvedLanguage)
                    )}
                    {entry.created_by_name ? ` · ${entry.created_by_name}` : ''}
                  </span>
                </div>
                <div className='flex shrink-0 items-center gap-2'>
                  <span
                    className={
                      entry.direction === 0
                        ? 'font-mono text-emerald-600 dark:text-emerald-400'
                        : 'font-mono text-red-600 dark:text-red-400'
                    }
                  >
                    {entry.direction === 0 ? '+' : '−'}
                    {grass(entry.amount)}
                  </span>
                  {canWrite ? (
                    <Button
                      variant='ghost'
                      size='icon'
                      className='size-6'
                      aria-label={t('Delete')}
                      title={t('Delete')}
                      disabled={ledgerDeleting}
                      onClick={() => setLedgerDeleteTarget(entry.id)}
                    >
                      <Trash2 className='size-3' />
                    </Button>
                  ) : null}
                </div>
              </div>
            ))}
          </div>
        ) : null}
        {ledgerViewState === 'empty' ? (
          <span className='text-muted-foreground py-3 text-center text-[11px]'>
            {t('No manual entries yet')}
          </span>
        ) : null}
        {!ledger.isError &&
        ledger.data &&
        ledger.data.total > ledger.data.page_size ? (
          <div className='flex items-center justify-center gap-2 text-[11px]'>
            <Button
              variant='outline'
              size='sm'
              className='h-6 text-[10px]'
              disabled={currentLedgerPage <= 1}
              onClick={() => setLedgerPage(currentLedgerPage - 1)}
            >
              {t('Previous')}
            </Button>
            <span className='text-muted-foreground'>
              {currentLedgerPage}/
              {Math.max(
                1,
                Math.ceil(ledger.data.total / ledger.data.page_size)
              )}
            </span>
            <Button
              variant='outline'
              size='sm'
              className='h-6 text-[10px]'
              disabled={
                currentLedgerPage >=
                Math.ceil(ledger.data.total / ledger.data.page_size)
              }
              onClick={() => setLedgerPage(currentLedgerPage + 1)}
            >
              {t('Next')}
            </Button>
          </div>
        ) : null}
      </div>

      <div className='flex items-end gap-4 border-b'>
        <div className='flex min-w-0 flex-1 items-center gap-5 overflow-x-auto'>
          {(
            [
              ['products', `${t('Products')} (${productRows.length})`],
              ['audits', t('Review queue')],
              ['orders', t('Orders')],
              ['after-sales', t('After-sales')],
              ['restock', t('Restock requests')],
              ['logs', t('Audit log')],
            ] as const
          ).map(([value, label]) => (
            <button
              key={value}
              type='button'
              onClick={() => setSection(value)}
              className={
                section === value
                  ? 'border-foreground text-foreground relative -mb-px shrink-0 border-b-2 pb-2 text-xs font-medium whitespace-nowrap'
                  : 'text-muted-foreground hover:text-foreground relative -mb-px shrink-0 border-b-2 border-transparent pb-2 text-xs whitespace-nowrap transition-colors'
              }
            >
              {label}
            </button>
          ))}
        </div>
        <div className='flex shrink-0 items-center gap-2 pb-1.5'>
          <Button
            variant='ghost'
            size='icon'
            className='size-7'
            onClick={() => void invalidate()}
          >
            <RefreshCw className='size-3.5' />
          </Button>
          {canWrite && section === 'products' ? (
            <Button size='sm' className='gap-1.5' onClick={openNew}>
              <Plus className='size-3.5' />
              {t('New product')}
            </Button>
          ) : null}
        </div>
      </div>

      {section === 'audits' ? <AuditPanel /> : null}
      {section === 'after-sales' ? <AfterSaleAdminPanel /> : null}
      {section === 'restock' ? <RestockRequestsPanel mode='admin' /> : null}

      {section === 'products' ? (
        <div className='bg-card divide-border divide-y overflow-hidden rounded-md border'>
          {productRows.length === 0 ? (
            <div className='text-muted-foreground px-4 py-10 text-center text-xs'>
              {products.isLoading ? t('Loading...') : t('No products yet')}
            </div>
          ) : (
            productRows.map((product) => (
              <div
                key={product.id}
                className='flex flex-col gap-3 px-3 py-3 sm:flex-row sm:items-start sm:gap-4'
              >
                <div className='bg-muted relative aspect-[4/3] w-20 shrink-0 overflow-hidden rounded-sm border sm:w-24'>
                  {product.cover_url ? (
                    <img
                      src={product.cover_url}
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
                        {product.name}
                      </div>
                      <div className='text-muted-foreground mt-1 text-[11px]'>
                        #{product.id} ·{' '}
                        {product.deliver_type === 'file'
                          ? t('File')
                          : product.stock_mode === 'copyable'
                            ? t('Copyable')
                            : t('Card code')}
                        {' · '}
                        {product.category || '—'}
                      </div>
                      <div className='text-muted-foreground mt-1 flex flex-wrap items-center gap-x-2.5 gap-y-0.5 text-[11px] tabular-nums'>
                        <span className='text-primary font-mono font-medium'>
                          {grass(product.price_quota)}
                        </span>
                        <span>
                          {t('Remaining {{n}}', { n: product.remain })}
                        </span>
                        <span>{t('Sold {{n}}', { n: product.sold })}</span>
                      </div>
                    </div>
                    <div className='flex shrink-0 flex-wrap justify-end gap-1'>
                      {product.status === 1 ? (
                        <Badge className='rounded-sm text-[10px]'>
                          {t('On shelf')}
                        </Badge>
                      ) : (
                        <Badge
                          variant='secondary'
                          className='rounded-sm text-[10px]'
                        >
                          {t('Off shelf')}
                        </Badge>
                      )}
                      {product.force_off === 1 ? (
                        <Badge
                          variant='destructive'
                          className='rounded-sm text-[10px]'
                        >
                          {t('Offline by admin')}
                        </Badge>
                      ) : null}
                      {product.pending_patch ? (
                        <Badge
                          variant='outline'
                          className='rounded-sm border-amber-500/60 text-[10px] text-amber-600'
                        >
                          {t('Change pending review')}
                        </Badge>
                      ) : null}
                    </div>
                  </div>

                  <div className='flex flex-wrap gap-1.5'>
                    <Button
                      variant='outline'
                      size='sm'
                      className='h-7 gap-1 px-2 text-[11px]'
                      disabled={!canWrite}
                      onClick={() => {
                        setEditing(product)
                        setEditorOpen(true)
                      }}
                    >
                      <Pencil className='size-3' />
                      {t('Edit')}
                    </Button>
                    <Button
                      variant='outline'
                      size='sm'
                      className='h-7 gap-1 px-2 text-[11px]'
                      disabled={!canWrite}
                      onClick={() => {
                        setStockProduct(product)
                        setStockOpen(true)
                      }}
                    >
                      <Boxes className='size-3' />
                      {t('Restock')}
                    </Button>
                    <Button
                      variant='outline'
                      size='sm'
                      className='h-7 gap-1 px-2 text-[11px]'
                      disabled={!canWrite}
                      onClick={() => void toggleStatus(product)}
                    >
                      {product.status === 1 ? (
                        <ArrowDownToLine className='size-3' />
                      ) : (
                        <ArrowUpFromLine className='size-3' />
                      )}
                      {product.status === 1 ? t('Off shelf') : t('On shelf')}
                    </Button>
                    <Button
                      variant='outline'
                      size='sm'
                      className='h-7 gap-1 px-2 text-[11px]'
                      disabled={previewBusy}
                      onClick={() => void openPreview(product)}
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
                      disabled={!canWrite}
                      onClick={() => setDeleteTarget(product)}
                    >
                      <Trash2 className='size-3' />
                      {t('Delete')}
                    </Button>
                  </div>
                </div>
              </div>
            ))
          )}
        </div>
      ) : null}

      {section === 'orders' ? (
        <div className='flex flex-col gap-2'>
          <div className='flex flex-wrap items-center gap-2'>
            <div className='relative'>
              <Search className='text-muted-foreground absolute top-1/2 left-2 size-3.5 -translate-y-1/2' />
              <Input
                value={keyword}
                onChange={(e) => {
                  setKeyword(e.target.value)
                  setPage(1)
                }}
                placeholder={t('Trade no / product / buyer')}
                className='h-7 w-56 pl-7 text-xs'
              />
            </div>
            <select
              className='border-input bg-background h-7 rounded-md border px-2 text-xs'
              value={String(status)}
              onChange={(e) => {
                setStatus(Number(e.target.value))
                setPage(1)
              }}
            >
              <option value='0'>{t('All status')}</option>
              <option value='1'>{t('Paid')}</option>
              <option value='2'>{t('Refunded')}</option>
              <option value='3'>{t('Closed')}</option>
            </select>
            <span className='text-muted-foreground ml-auto text-[11px]'>
              {t('Orders in total')} {orderTotal}
            </span>
          </div>

          <div className='hidden overflow-x-auto rounded-md border lg:block'>
            <table className='w-full text-xs'>
              <thead className='bg-muted/50 text-muted-foreground'>
                <tr>
                  <th className='px-2 py-2 text-left font-medium'>
                    {t('Trade no')}
                  </th>
                  <th className='px-2 py-2 text-left font-medium'>
                    {t('Product')}
                  </th>
                  <th className='px-2 py-2 text-left font-medium'>
                    {t('Buyer')}
                  </th>
                  <th className='px-2 py-2 text-left font-medium'>
                    {t('Seller')}
                  </th>
                  <th className='px-2 py-2 text-right font-medium'>
                    {t('Amount')}
                  </th>
                  <th className='px-2 py-2 text-right font-medium'>
                    {t('Commission')}
                  </th>
                  <th className='px-2 py-2 text-right font-medium'>
                    {t('Seller income')}
                  </th>
                  <th className='px-2 py-2 text-right font-medium'>
                    {t('Site revenue')}
                  </th>
                  <th className='px-2 py-2 text-left font-medium'>
                    {t('Status')}
                  </th>
                  <th className='px-2 py-2 text-right font-medium'>
                    {t('Actions')}
                  </th>
                </tr>
              </thead>
              <tbody className='divide-y'>
                {orderRows.length === 0 ? (
                  <tr>
                    <td
                      colSpan={10}
                      className='text-muted-foreground px-2 py-8 text-center'
                    >
                      {orders.isLoading ? t('Loading...') : t('No orders yet')}
                    </td>
                  </tr>
                ) : (
                  orderRows.map((order) => {
                    const financials = getOrderFinancials(order)
                    return (
                      <tr
                        key={order.id}
                        className='hover:bg-muted/30 align-top'
                      >
                        <td className='px-2 py-2 font-mono text-[10px]'>
                          <div>{order.trade_no}</div>
                          <div className='text-muted-foreground'>
                            {new Date(order.created_at * 1000).toLocaleString()}
                          </div>
                        </td>
                        <td className='px-2 py-2'>
                          <div className='max-w-[220px] truncate'>
                            {order.product_name}
                          </div>
                          <div className='mt-0.5 flex items-center gap-1'>
                            <OrderKindBadges order={order} />
                            <span className='text-muted-foreground text-[10px]'>
                              ×{order.quantity}
                            </span>
                          </div>
                        </td>
                        <td className='px-2 py-2'>
                          <div className='max-w-[120px] truncate'>
                            {order.buyer_name || `#${order.user_id}`}
                          </div>
                          <div className='text-muted-foreground font-mono text-[10px]'>
                            #{order.user_id}
                          </div>
                        </td>
                        <td className='px-2 py-2'>
                          <div className='max-w-[120px] truncate'>
                            {order.seller_user_id
                              ? order.seller_name || `#${order.seller_user_id}`
                              : t('Official product')}
                          </div>
                          {order.seller_user_id ? (
                            <div className='text-muted-foreground font-mono text-[10px]'>
                              #{order.seller_user_id}
                            </div>
                          ) : null}
                        </td>
                        <td className='px-2 py-2 text-right'>
                          <div className='font-mono'>
                            {grass(order.total_price)}
                          </div>
                          <div className='text-muted-foreground font-mono text-[10px]'>
                            {grass(order.unit_price)} × {order.quantity}
                          </div>
                        </td>
                        <td className='px-2 py-2 text-right'>
                          <div className='font-mono'>
                            {financials.commissionAmount}
                          </div>
                          {financials.commissionPercent !== null ? (
                            <div className='text-muted-foreground font-mono text-[10px]'>
                              {financials.commissionPercent}%
                            </div>
                          ) : null}
                        </td>
                        <td className='px-2 py-2 text-right font-mono'>
                          {financials.sellerIncome}
                        </td>
                        <td className='px-2 py-2 text-right font-mono'>
                          {financials.siteRevenue}
                        </td>
                        <td className='px-2 py-2'>
                          <OrderStatusBadge status={order.status} />
                        </td>
                        <td className='px-2 py-2'>
                          <div className='flex justify-end'>
                            <OrderActions
                              order={order}
                              canReveal={canReveal}
                              canWrite={canWrite}
                              onReveal={() => setRevealOrder(order.id)}
                              onResend={() =>
                                setOrderAction({ kind: 'resend', order })
                              }
                              onRefund={() =>
                                setOrderAction({ kind: 'refund', order })
                              }
                            />
                          </div>
                        </td>
                      </tr>
                    )
                  })
                )}
              </tbody>
            </table>
          </div>

          <div className='divide-border bg-card divide-y overflow-hidden rounded-md border lg:hidden'>
            {orderRows.length === 0 ? (
              <div className='text-muted-foreground rounded-md border px-3 py-8 text-center text-xs'>
                {orders.isLoading ? t('Loading...') : t('No orders yet')}
              </div>
            ) : (
              orderRows.map((order) => {
                const financials = getOrderFinancials(order)
                return (
                  <div key={order.id} className='bg-card px-3 py-3'>
                    <div className='flex items-start justify-between gap-2'>
                      <span className='font-mono text-[10px] break-all'>
                        {order.trade_no}
                      </span>
                      <OrderStatusBadge status={order.status} />
                    </div>
                    <div className='mt-1.5 text-xs font-medium'>
                      {order.product_name}
                    </div>
                    <div className='mt-1 flex flex-wrap items-center gap-1'>
                      <OrderKindBadges order={order} />
                      <span className='text-muted-foreground text-[10px]'>
                        ×{order.quantity}
                      </span>
                    </div>
                    <div className='mt-2 grid grid-cols-2 gap-x-3 gap-y-1 text-[11px]'>
                      <div className='truncate'>
                        <span className='text-muted-foreground'>
                          {t('Buyer')}{' '}
                        </span>
                        {order.buyer_name || `#${order.user_id}`}
                      </div>
                      <div className='truncate'>
                        <span className='text-muted-foreground'>
                          {t('Seller')}{' '}
                        </span>
                        {order.seller_user_id
                          ? order.seller_name || `#${order.seller_user_id}`
                          : t('Official product')}
                      </div>
                      <div>
                        <span className='text-muted-foreground'>
                          {t('Amount')}{' '}
                        </span>
                        <span className='font-mono'>
                          {grass(order.total_price)}
                        </span>
                      </div>
                      <div>
                        <span className='text-muted-foreground'>
                          {t('Commission')}{' '}
                        </span>
                        <span className='font-mono'>
                          {financials.commissionAmount}
                          {financials.commissionPercent !== null
                            ? ` (${financials.commissionPercent}%)`
                            : ''}
                        </span>
                      </div>
                      <div>
                        <span className='text-muted-foreground'>
                          {t('Seller income')}{' '}
                        </span>
                        <span className='font-mono'>
                          {financials.sellerIncome}
                        </span>
                      </div>
                      <div>
                        <span className='text-muted-foreground'>
                          {t('Site revenue')}{' '}
                        </span>
                        <span className='font-mono'>
                          {financials.siteRevenue}
                        </span>
                      </div>
                      <div className='text-muted-foreground text-[10px]'>
                        {new Date(order.created_at * 1000).toLocaleString()}
                      </div>
                    </div>
                    <div className='mt-2'>
                      <OrderActions
                        order={order}
                        canReveal={canReveal}
                        canWrite={canWrite}
                        onReveal={() => setRevealOrder(order.id)}
                        onResend={() =>
                          setOrderAction({ kind: 'resend', order })
                        }
                        onRefund={() =>
                          setOrderAction({ kind: 'refund', order })
                        }
                      />
                    </div>
                  </div>
                )
              })
            )}
          </div>

          {pageCount > 1 ? (
            <div className='flex items-center justify-center gap-2 text-xs'>
              <Button
                variant='outline'
                size='sm'
                disabled={page <= 1}
                onClick={() => setPage((p) => Math.max(1, p - 1))}
              >
                {t('Previous')}
              </Button>
              <span className='text-muted-foreground font-mono'>
                {page} / {pageCount}
              </span>
              <Button
                variant='outline'
                size='sm'
                disabled={page >= pageCount}
                onClick={() => setPage((p) => Math.min(pageCount, p + 1))}
              >
                {t('Next')}
              </Button>
            </div>
          ) : null}
        </div>
      ) : null}

      {section === 'logs' ? (
        <div className='max-h-[60vh] overflow-y-auto rounded-md border'>
          <table className='w-full text-xs'>
            <thead className='bg-muted/50 text-muted-foreground sticky top-0'>
              <tr>
                <th className='px-2 py-2 text-left font-medium'>ID</th>
                <th className='px-2 py-2 text-left font-medium'>
                  {t('Actor')}
                </th>
                <th className='px-2 py-2 text-left font-medium'>
                  {t('Action')}
                </th>
                <th className='px-2 py-2 text-left font-medium'>
                  {t('Target')}
                </th>
                <th className='px-2 py-2 text-left font-medium'>
                  {t('Detail')}
                </th>
                <th className='px-2 py-2 text-left font-medium'>{t('Time')}</th>
              </tr>
            </thead>
            <tbody className='divide-y'>
              {logRows.length === 0 ? (
                <tr>
                  <td
                    colSpan={6}
                    className='text-muted-foreground px-2 py-8 text-center'
                  >
                    {logs.isLoading ? t('Loading...') : t('No records')}
                  </td>
                </tr>
              ) : (
                logRows.map((log) => (
                  <tr key={log.id}>
                    <td className='text-muted-foreground px-2 py-1.5 font-mono'>
                      {log.id}
                    </td>
                    <td className='px-2 py-1.5 font-mono'>{log.actor}</td>
                    <td className='px-2 py-1.5 font-mono text-[10px]'>
                      {log.action}
                    </td>
                    <td className='px-2 py-1.5 font-mono text-[10px]'>
                      {log.product_id ? `P${log.product_id}` : '—'}
                      {log.order_id ? ` / O${log.order_id}` : ''}
                    </td>
                    <td className='max-w-[280px] truncate px-2 py-1.5 font-mono text-[10px]'>
                      {log.detail}
                    </td>
                    <td className='text-muted-foreground px-2 py-1.5 text-[10px]'>
                      {new Date(log.created_at * 1000).toLocaleString()}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      ) : null}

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

      <ProductEditor
        open={editorOpen}
        product={editing}
        onOpenChange={setEditorOpen}
        onSaved={() => void invalidate()}
      />
      <StockManagerDialog
        product={stockProduct}
        open={stockOpen}
        onOpenChange={(v) => {
          setStockOpen(v)
          if (!v) void invalidate()
        }}
      />
      <OrderActionDialog
        action={orderAction}
        onClose={() => setOrderAction(null)}
        onDone={() => void invalidate()}
      />
      <ContentDialog
        orderId={revealOrder}
        onClose={() => setRevealOrder(null)}
      />

      <ConfirmDialog
        open={ledgerDeleteTarget !== null}
        onOpenChange={(open) => {
          if (!open && !ledgerDeleting) setLedgerDeleteTarget(null)
        }}
        title={t('Delete')}
        desc={t('This action cannot be undone.')}
        confirmText={t('Delete')}
        destructive
        isLoading={ledgerDeleting}
        handleConfirm={() => void removeLedger()}
      />

      <Dialog open={ledgerOpen} onOpenChange={setLedgerOpen}>
        <DialogContent className='sm:max-w-sm'>
          <DialogHeader>
            <DialogTitle className='text-base'>
              {t('Manual ledger')}
            </DialogTitle>
            <DialogDescription className='text-xs'>
              {t(
                'Record income or expense outside payment callbacks; shown separately from sales'
              )}
            </DialogDescription>
          </DialogHeader>
          <div className='flex gap-1.5'>
            <button
              type='button'
              onClick={() => setLedgerDirection(0)}
              className={
                ledgerDirection === 0
                  ? 'rounded-sm border bg-emerald-600 px-3 py-1 text-xs text-white'
                  : 'hover:bg-muted rounded-sm border px-3 py-1 text-xs'
              }
            >
              {t('Income')}
            </button>
            <button
              type='button'
              onClick={() => setLedgerDirection(1)}
              className={
                ledgerDirection === 1
                  ? 'rounded-sm border bg-red-600 px-3 py-1 text-xs text-white'
                  : 'hover:bg-muted rounded-sm border px-3 py-1 text-xs'
              }
            >
              {t('Expense')}
            </button>
          </div>
          <Input
            value={ledgerAmount}
            inputMode='decimal'
            onChange={(e) => {
              const value = e.target.value.replaceAll(/[^0-9.]/g, '')
              const decimalPoint = value.indexOf('.')
              setLedgerAmount(
                decimalPoint < 0
                  ? value
                  : value.slice(0, decimalPoint + 1) +
                      value.slice(decimalPoint + 1).replaceAll('.', '')
              )
            }}
            placeholder={t('Amount in 🍀')}
          />
          <Textarea
            value={ledgerNote}
            maxLength={300}
            rows={2}
            onChange={(e) => setLedgerNote(e.target.value)}
            placeholder={t('Note (optional)')}
          />
          <div className='text-muted-foreground text-[11px]'>
            {t('New')}: {grass(quotaFromGrass(Number(ledgerAmount || 0)))}
          </div>
          <DialogFooter className='gap-2'>
            <Button variant='outline' onClick={() => setLedgerOpen(false)}>
              {t('Cancel')}
            </Button>
            <Button
              className='gap-1.5'
              disabled={ledgerBusy}
              onClick={() => void submitLedger()}
            >
              {ledgerBusy ? <Loader2 className='size-4 animate-spin' /> : null}
              {t('Save')}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={commissionOpen} onOpenChange={setCommissionOpen}>
        <DialogContent className='sm:max-w-sm'>
          <DialogHeader>
            <DialogTitle className='text-base'>
              {t('Platform commission')}
            </DialogTitle>
            <DialogDescription className='text-xs'>
              {t(
                'Percent taken from each seller sale; affects new orders only'
              )}
            </DialogDescription>
          </DialogHeader>
          <Input
            value={commissionValue}
            inputMode='numeric'
            onChange={(e) =>
              setCommissionValue(e.target.value.replaceAll(/[^\d]/g, ''))
            }
            placeholder='10'
          />
          <DialogFooter className='gap-2'>
            <Button variant='outline' onClick={() => setCommissionOpen(false)}>
              {t('Cancel')}
            </Button>
            <Button
              className='gap-1.5'
              disabled={commissionBusy}
              onClick={async () => {
                setCommissionBusy(true)
                try {
                  await setMarketCommission(Number(commissionValue || 0))
                  toast.success(t('Saved'))
                  setCommissionOpen(false)
                  void invalidate()
                } catch (error) {
                  toast.error(
                    error instanceof Error
                      ? error.message
                      : t('Operation failed')
                  )
                } finally {
                  setCommissionBusy(false)
                }
              }}
            >
              {commissionBusy ? (
                <Loader2 className='size-4 animate-spin' />
              ) : null}
              {t('Save')}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={depositOpen} onOpenChange={setDepositOpen}>
        <DialogContent className='sm:max-w-sm'>
          <DialogHeader>
            <DialogTitle className='text-base'>
              {t('Seller deposit')}
            </DialogTitle>
            <DialogDescription className='text-xs'>
              {t('Deposit is set in 🍀. Enter 0 to waive it.')}
            </DialogDescription>
          </DialogHeader>
          <Input
            value={depositValue}
            inputMode='decimal'
            onChange={(e) =>
              setDepositValue(e.target.value.replaceAll(/[^0-9.]/g, ''))
            }
            placeholder='5'
          />
          <div className='text-muted-foreground flex flex-col gap-0.5 text-[11px]'>
            <span>
              {t('Current')}: {grass(depositSetting.data?.amount ?? 0)}
            </span>
            <span>
              {t('New')}: {grass(quotaFromGrass(Number(depositValue || 0)))}
            </span>
          </div>
          <DialogFooter className='gap-2'>
            <Button variant='outline' onClick={() => setDepositOpen(false)}>
              {t('Cancel')}
            </Button>
            <Button
              className='gap-1.5'
              disabled={depositBusy}
              onClick={async () => {
                setDepositBusy(true)
                try {
                  await setMarketDeposit(
                    quotaFromGrass(Number(depositValue || 0))
                  )
                  toast.success(t('Saved'))
                  setDepositOpen(false)
                  void invalidate()
                } catch (error) {
                  toast.error(
                    error instanceof Error
                      ? error.message
                      : t('Operation failed')
                  )
                } finally {
                  setDepositBusy(false)
                }
              }}
            >
              {depositBusy ? <Loader2 className='size-4 animate-spin' /> : null}
              {t('Save')}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  )
}
