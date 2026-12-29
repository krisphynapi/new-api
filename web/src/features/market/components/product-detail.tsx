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
import { useQueryClient } from '@tanstack/react-query'
import {
  ArrowLeft,
  Check,
  Copy,
  Minus,
  PackagePlus,
  Plus,
  Store,
} from 'lucide-react'
import { useMemo, useRef, useState } from 'react'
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
import { Markdown } from '@/components/ui/markdown'
import { Separator } from '@/components/ui/separator'
import { Textarea } from '@/components/ui/textarea'
import { useStatus } from '@/hooks/use-status'
import { cn } from '@/lib/utils'
import { useAuthStore } from '@/stores/auth-store'

import {
  createMarketRestockRequest,
  getMyMarketOrder,
  purchaseMarketProduct,
  useMarketProduct,
  type MarketProduct,
} from '../api'
import { grass, marketText } from '../format'
import '../market-white.css'
import { DeliveryContentView } from './delivery-content'

type GalleryItem = { url: string; caption?: string }
type SpecItem = { k: string; v: string }
type FaqItem = { q: string; a: string }

function parseJsonArray<T>(raw: string): T[] {
  if (!raw) return []
  try {
    const parsed = JSON.parse(raw)
    return Array.isArray(parsed) ? (parsed as T[]) : []
  } catch {
    return []
  }
}

function toCover(product: MarketProduct): string {
  if (product.cover_url) return product.cover_url
  return parseJsonArray<GalleryItem>(product.gallery)[0]?.url ?? ''
}

function Gallery(props: { product: MarketProduct }) {
  const gallery = useMemo(
    () => parseJsonArray<GalleryItem>(props.product.gallery),
    [props.product.gallery]
  )
  const cover = toCover(props.product)
  const thumbs = useMemo(() => {
    const all = [cover, ...gallery.map((g) => g.url)].filter(Boolean)
    return [...new Set(all)]
  }, [cover, gallery])
  const [active, setActive] = useState(cover)
  const [zoom, setZoom] = useState(false)

  return (
    <>
      <div className='bg-muted relative aspect-[4/3] max-h-[42svh] overflow-hidden rounded-md border sm:max-h-[46svh]'>
        {active ? (
          <img
            src={active}
            alt={props.product.name}
            className='size-full cursor-zoom-in object-contain'
            onClick={() => setZoom(true)}
          />
        ) : (
          <div className='text-muted-foreground/40 flex size-full items-center justify-center'>
            <Store className='size-12' />
          </div>
        )}
      </div>
      {thumbs.length > 1 ? (
        <div className='flex gap-2 overflow-x-auto pb-1'>
          {thumbs.map((url) => (
            <button
              key={url}
              type='button'
              onClick={() => setActive(url)}
              className={cn(
                'mw-market-thumb bg-muted size-16 shrink-0 overflow-hidden rounded-sm border transition-colors',
                active === url
                  ? 'border-primary'
                  : 'border-transparent opacity-75 hover:opacity-100'
              )}
            >
              <img src={url} alt='' className='size-full object-cover' />
            </button>
          ))}
        </div>
      ) : null}
      <Dialog open={zoom} onOpenChange={setZoom}>
        <DialogContent className='max-w-4xl p-2 sm:p-3'>
          <img
            src={active}
            alt={props.product.name}
            className='max-h-[80vh] w-full object-contain'
          />
        </DialogContent>
      </Dialog>
    </>
  )
}

// Imported products can contain identical rows without server-side IDs.
function keyedRows<T>(rows: T[]) {
  const counts = new Map<string, number>()
  return rows.map((row) => {
    const value = JSON.stringify(row)
    const occurrence = counts.get(value) ?? 0
    counts.set(value, occurrence + 1)
    return { row, key: `${value}:${occurrence}` }
  })
}

function SpecsTable(props: { specs: SpecItem[]; previewMode: boolean }) {
  if (props.specs.length === 0) return null
  return (
    <div className='divide-border border-border divide-y border-y'>
      {keyedRows(props.specs).map(({ row: s, key }) => (
        <div
          key={key}
          className={cn(
            'grid min-w-0 grid-cols-[minmax(0,110px)_minmax(0,1fr)] gap-3 py-2 text-xs',
            props.previewMode
              ? '@sm:grid-cols-[minmax(0,160px)_minmax(0,1fr)]'
              : 'sm:grid-cols-[minmax(0,160px)_minmax(0,1fr)]'
          )}
        >
          <span className='text-muted-foreground min-w-0 [overflow-wrap:anywhere]'>
            {s.k}
          </span>
          <span className='min-w-0 [overflow-wrap:anywhere]'>{s.v}</span>
        </div>
      ))}
    </div>
  )
}

function FaqList(props: { faq: FaqItem[] }) {
  const [openIndex, setOpenIndex] = useState<number | null>(null)
  if (props.faq.length === 0) return null
  return (
    <div className='divide-border border-border divide-y border-y'>
      {keyedRows(props.faq).map(({ row: f, key }, i) => (
        <div key={key}>
          <button
            type='button'
            aria-expanded={openIndex === i}
            onClick={() => setOpenIndex(openIndex === i ? null : i)}
            className='hover:text-primary flex w-full items-center justify-between gap-3 py-3 text-left text-xs font-medium transition-colors'
          >
            <span>{f.q}</span>
            <Plus
              className={cn(
                'text-muted-foreground size-3.5 shrink-0 transition-transform',
                openIndex === i && 'rotate-45'
              )}
            />
          </button>
          {openIndex === i ? (
            <div className='mw-market-faq-answer text-muted-foreground pb-3 text-xs leading-relaxed whitespace-pre-wrap'>
              {f.a}
            </div>
          ) : null}
        </div>
      ))}
    </div>
  )
}

function ProductPurchaseCard(props: {
  product: MarketProduct
  previewMode: boolean
  onBuy: () => void
  onRestock: () => void
}) {
  const { t } = useTranslation()
  let buyButtonLabel = t('Buy with balance')

  if (props.previewMode) {
    buyButtonLabel = t('Preview mode · buying disabled')
  } else if (props.product.sold_out) {
    buyButtonLabel = t('Sold out')
  }

  return (
    <div
      className={cn(
        'bg-card flex flex-col gap-3 rounded-md border p-4',
        !props.previewMode && 'sticky top-3'
      )}
    >
      <div className='flex flex-col gap-1'>
        <span className='text-primary font-mono text-xl font-semibold tabular-nums'>
          {grass(props.product.price_quota)}
        </span>
        <span className='text-muted-foreground text-[11px]'>
          {t('Remaining {{n}}', { n: props.product.remain })} ·{' '}
          {t('Sold {{n}}', { n: props.product.sold })}
        </span>
      </div>
      <Button
        className='w-full'
        disabled={props.product.sold_out || props.previewMode}
        onClick={props.onBuy}
      >
        {buyButtonLabel}
      </Button>
      <Button
        variant='outline'
        className='w-full gap-1.5'
        disabled={props.previewMode}
        onClick={props.onRestock}
      >
        <PackagePlus className='size-3.5' />
        {t('Request restock')}
      </Button>
      {props.product.purchase_limit > 0 ? (
        <p className='text-muted-foreground text-[11px]'>
          {t('Limit {{n}} per user', { n: props.product.purchase_limit })}
        </p>
      ) : null}
      {props.product.deliver_type === 'file' ? (
        <p className='text-muted-foreground text-[11px]'>
          {t('Digital file delivery')}
        </p>
      ) : null}
      {props.product.deliver_type === 'bundle' ? (
        <p className='text-muted-foreground text-[11px]'>
          {t('Text + images + files delivery')}
        </p>
      ) : null}
    </div>
  )
}

function BuyDialog(props: {
  product: MarketProduct
  open: boolean
  onOpenChange: (open: boolean) => void
}) {
  const { t } = useTranslation()
  const product = props.product
  const user = useAuthStore((state) => state.auth.user)
  const balance = user?.quota ?? 0
  const { status } = useStatus()
  const hasUserAgreement = Boolean(status?.user_agreement_enabled)
  const hasPrivacyPolicy = Boolean(status?.privacy_policy_enabled)
  const requiresLegalConsent = hasUserAgreement || hasPrivacyPolicy
  const [quantity, setQuantity] = useState(1)
  const [agree, setAgree] = useState(product.purchase_notes ? false : true)
  const [agreeLegal, setAgreeLegal] = useState(false)
  const [result, setResult] = useState<{
    orderId: number
    tradeNo: string
    content: string[]
    items: import('../api').MarketOrderItem[]
  } | null>(null)
  const [paying, setPaying] = useState(false)
  const idemRef = useRef<string>(crypto.randomUUID())
  const queryClient = useQueryClient()

  const maxQuantity = Math.max(
    1,
    Math.min(
      50,
      product.purchase_limit > 0 ? product.purchase_limit : 50,
      product.remain > 0 ? product.remain : 50
    )
  )
  const total = product.price_quota * quantity
  const insufficient = balance < total
  const canBuy =
    !product.sold_out &&
    agree &&
    (!requiresLegalConsent || agreeLegal) &&
    !insufficient &&
    !paying

  const pay = async () => {
    if (!canBuy) return
    setPaying(true)
    try {
      const res = await purchaseMarketProduct({
        product_id: product.id,
        quantity,
        idempotency_key: idemRef.current,
      })
      setResult({
        orderId: res.order.id,
        tradeNo: res.order.trade_no,
        content: res.content,
        items: res.items ?? [],
      })
      idemRef.current = crypto.randomUUID()
      // 成交后库存/销量已变化：刷新详情与列表，避免页面继续显示旧的剩余数量。
      void queryClient.invalidateQueries({
        queryKey: ['market-product', product.id],
      })
      void queryClient.invalidateQueries({ queryKey: ['market-products'] })
      void queryClient.invalidateQueries({ queryKey: ['market-orders'] })
    } catch (error) {
      toast.error(error instanceof Error ? error.message : t('Purchase failed'))
    } finally {
      setPaying(false)
    }
  }

  const copyAll = async () => {
    if (!result) return
    try {
      await navigator.clipboard.writeText(result.content.join('\n'))
      toast.success(t('Copied'))
    } catch {
      toast.error(t('Copy failed'))
    }
  }

  return (
    <Dialog
      open={props.open}
      onOpenChange={(v) => {
        props.onOpenChange(v)
        if (!v) setResult(null)
      }}
    >
      <DialogContent className='sm:max-w-xl'>
        {result ? (
          <>
            <DialogHeader>
              <DialogTitle className='flex items-center gap-2 text-base'>
                <Check className='size-4 text-emerald-500' />
                {t('Purchase successful')}
              </DialogTitle>
              <DialogDescription className='font-mono text-xs'>
                {result.tradeNo}
              </DialogDescription>
            </DialogHeader>
            {product.success_tips ? (
              <div className='text-muted-foreground rounded-md border border-dashed px-3 py-2 text-xs whitespace-pre-wrap'>
                {marketText(product.success_tips)}
              </div>
            ) : null}
            <div className='flex max-h-[45vh] flex-col gap-2 overflow-y-auto'>
              {result.items.length > 0
                ? result.items.map((item) => (
                    <div key={item.id} className='rounded-md border p-2'>
                      <DeliveryContentView
                        item={item}
                        compact
                        resolveDownloadUrl={async (_file, index) => {
                          const fresh = await getMyMarketOrder(result.orderId)
                          const freshItem = fresh.items.find(
                            (entry) => entry.id === item.id
                          )
                          return freshItem?.files?.[index]?.download_url
                        }}
                      />
                    </div>
                  ))
                : keyedRows(result.content).map(({ row: line, key }) => (
                    <div
                      key={key}
                      className='bg-muted/40 flex items-start justify-between gap-2 rounded-md border px-2.5 py-2'
                    >
                      <span className='font-mono text-xs break-all whitespace-pre-wrap'>
                        {line}
                      </span>
                      <Button
                        type='button'
                        variant='ghost'
                        size='icon'
                        className='size-6 shrink-0'
                        onClick={async () => {
                          try {
                            await navigator.clipboard.writeText(line)
                            toast.success(t('Copied'))
                          } catch {
                            toast.error(t('Copy failed'))
                          }
                        }}
                      >
                        <Copy className='size-3.5' />
                      </Button>
                    </div>
                  ))}
            </div>
            <DialogFooter>
              <Button variant='outline' className='gap-1.5' onClick={copyAll}>
                <Copy className='size-4' />
                {t('Copy all')}
              </Button>
              <Button
                onClick={() => {
                  props.onOpenChange(false)
                  setResult(null)
                }}
              >
                {t('Done')}
              </Button>
            </DialogFooter>
          </>
        ) : (
          <>
            <DialogHeader>
              <DialogTitle className='text-base'>
                {t('Confirm purchase')}
              </DialogTitle>
              <DialogDescription className='text-xs'>
                {product.name} · {t('{{n}} item(s)', { n: quantity })}
              </DialogDescription>
            </DialogHeader>
            <div className='flex flex-col gap-3'>
              <div className='flex items-center justify-between'>
                <span className='text-muted-foreground text-xs'>
                  {t('Quantity')}
                </span>
                <div className='flex items-center gap-1'>
                  <Button
                    type='button'
                    variant='outline'
                    size='icon'
                    className='size-7'
                    disabled={quantity <= 1}
                    onClick={() => setQuantity((v) => Math.max(1, v - 1))}
                  >
                    <Minus className='size-3.5' />
                  </Button>
                  <span className='w-8 text-center font-mono text-sm tabular-nums'>
                    {quantity}
                  </span>
                  <Button
                    type='button'
                    variant='outline'
                    size='icon'
                    className='size-7'
                    disabled={quantity >= maxQuantity}
                    onClick={() =>
                      setQuantity((v) => Math.min(maxQuantity, v + 1))
                    }
                  >
                    <Plus className='size-3.5' />
                  </Button>
                </div>
              </div>
              <Separator />
              <div className='flex justify-between text-sm'>
                <span className='text-muted-foreground text-xs'>
                  {t('Payable')}
                </span>
                <span className='font-mono font-semibold'>{grass(total)}</span>
              </div>
              <div className='flex justify-between text-[11px]'>
                <span className='text-muted-foreground'>{t('Balance')}</span>
                <span
                  className={cn(
                    'font-mono',
                    insufficient && 'text-destructive'
                  )}
                >
                  {grass(balance)}
                </span>
              </div>
              {product.purchase_notes ? (
                <span className='text-muted-foreground text-[11px] font-medium'>
                  {t('Purchase notes')}
                </span>
              ) : null}
              {product.purchase_notes ? (
                <label className='text-muted-foreground flex items-start gap-2 text-[11px] leading-relaxed'>
                  <Checkbox
                    checked={agree}
                    onCheckedChange={(v) => setAgree(v === true)}
                    className='mt-0.5'
                  />
                  <span className='whitespace-pre-wrap'>
                    {marketText(product.purchase_notes)}
                  </span>
                </label>
              ) : null}
              {requiresLegalConsent ? (
                <label className='text-muted-foreground flex items-start gap-2 text-[11px] leading-relaxed'>
                  <Checkbox
                    checked={agreeLegal}
                    onCheckedChange={(v) => setAgreeLegal(v === true)}
                    className='mt-0.5'
                  />
                  <span className='whitespace-pre-wrap'>
                    {t('I have read and agree to the')}{' '}
                    {hasUserAgreement && (
                      <a
                        href='/user-agreement'
                        target='_blank'
                        rel='noopener noreferrer'
                        className='text-primary hover:underline'
                      >
                        {t('User Agreement')}
                      </a>
                    )}
                    {hasUserAgreement && hasPrivacyPolicy && ` ${t('and')} `}
                    {hasPrivacyPolicy && (
                      <a
                        href='/privacy-policy'
                        target='_blank'
                        rel='noopener noreferrer'
                        className='text-primary hover:underline'
                      >
                        {t('Privacy Policy')}
                      </a>
                    )}
                    .
                  </span>
                </label>
              ) : null}
            </div>
            <DialogFooter>
              <Button
                variant='outline'
                onClick={() => props.onOpenChange(false)}
              >
                {t('Cancel')}
              </Button>
              <Button disabled={!canBuy} onClick={pay}>
                {insufficient
                  ? t('Insufficient balance')
                  : t('Confirm and pay')}
              </Button>
            </DialogFooter>
          </>
        )}
      </DialogContent>
    </Dialog>
  )
}

function RestockDialog(props: {
  product: MarketProduct
  open: boolean
  onOpenChange: (open: boolean) => void
}) {
  const { t } = useTranslation()
  const queryClient = useQueryClient()
  const [note, setNote] = useState('')
  const [sending, setSending] = useState(false)

  const submit = async () => {
    if (!props.product.id) return
    setSending(true)
    try {
      const res = await createMarketRestockRequest(
        props.product.id,
        note.trim()
      )
      if ('duplicate' in res && res.duplicate) {
        toast.success(t('Restock request already submitted'))
      } else {
        toast.success(t('Restock request sent to the seller and admin'))
      }
      setNote('')
      props.onOpenChange(false)
      await queryClient.invalidateQueries({
        queryKey: ['market-inbox-summary'],
      })
    } catch (error) {
      toast.error(
        error instanceof Error ? error.message : t('Operation failed')
      )
    } finally {
      setSending(false)
    }
  }

  return (
    <Dialog open={props.open} onOpenChange={props.onOpenChange}>
      <DialogContent className='sm:max-w-md'>
        <DialogHeader>
          <DialogTitle className='flex items-center gap-2 text-base'>
            <PackagePlus className='size-4' />
            {t('Request restock')}
          </DialogTitle>
          <DialogDescription className='text-xs'>
            {props.product.name}
          </DialogDescription>
        </DialogHeader>
        <div className='flex flex-col gap-2'>
          <p className='text-muted-foreground text-[11px]'>
            {t(
              'Seller and admin will be notified. You can submit this even when the product is sold out.'
            )}
          </p>
          <Textarea
            value={note}
            onChange={(event) => setNote(event.target.value)}
            className='min-h-[76px] text-xs'
            maxLength={300}
            placeholder={t(
              'Optional: how many units you need, or when you need them'
            )}
          />
          <span className='text-muted-foreground text-right text-[10px]'>
            {note.length}/300
          </span>
        </div>
        <DialogFooter className='gap-2'>
          <Button variant='outline' onClick={() => props.onOpenChange(false)}>
            {t('Cancel')}
          </Button>
          <Button
            disabled={sending}
            className='gap-1.5'
            onClick={() => void submit()}
          >
            {sending ? t('Submitting...') : t('Send restock request')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

export function ProductDetailPage(props: {
  productId: number
  onBack: () => void
  /** 卖家预览：直接注入商品数据，跳过公开接口（待审核商品公开接口取不到） */
  previewProduct?: MarketProduct
}) {
  const { t } = useTranslation()
  const previewMode = Boolean(props.previewProduct)
  const query = useMarketProduct(props.productId, !previewMode)
  const product = props.previewProduct ?? query.data
  const [buyOpen, setBuyOpen] = useState(false)
  const [restockOpen, setRestockOpen] = useState(false)

  if (!previewMode && query.isLoading) {
    return (
      <div className='text-muted-foreground rounded-md border px-4 py-16 text-center text-xs'>
        {t('Loading...')}
      </div>
    )
  }
  if (!product) {
    return (
      <div className='flex flex-col items-center gap-3 rounded-md border px-4 py-16 text-center text-xs'>
        <Store className='size-8 opacity-40' />
        {t('Product not found')}
        <Button variant='outline' size='sm' onClick={props.onBack}>
          {t('Back to market')}
        </Button>
      </div>
    )
  }

  const specs = parseJsonArray<SpecItem>(product.specs)
  const faq = parseJsonArray<FaqItem>(product.faq)
  const gallery = parseJsonArray<GalleryItem>(product.gallery)

  return (
    <div
      className={cn(
        'mw-market-detail flex min-h-0 min-w-0 flex-1 flex-col gap-4 overflow-y-auto px-3 pt-3 sm:px-4',
        previewMode && '@container/market-preview',
        previewMode ? 'pb-4' : 'pb-24 lg:pb-6'
      )}
    >
      <button
        type='button'
        onClick={props.onBack}
        className='text-muted-foreground hover:text-foreground flex w-fit items-center gap-1 text-xs'
      >
        <ArrowLeft className='size-3.5' />
        {t(previewMode ? 'Close preview' : 'Back to market')}
      </button>

      <div
        className={cn(
          'grid min-w-0 grid-cols-1 gap-4',
          previewMode
            ? '@2xl:grid-cols-[minmax(0,1fr)_320px]'
            : 'lg:grid-cols-[minmax(0,1fr)_320px]'
        )}
      >
        <div className='flex min-w-0 flex-col gap-4'>
          <Gallery product={product} />

          <div className='flex flex-col gap-1.5'>
            <div className='text-muted-foreground flex flex-wrap items-center gap-x-2 gap-y-1 text-[11px]'>
              <span className='text-foreground font-medium'>
                {product.is_official ? t('Official') : t('User listing')}
              </span>
              {product.category ? (
                <>
                  <span aria-hidden>·</span>
                  <span>{product.category}</span>
                </>
              ) : null}
              <span aria-hidden>·</span>
              <span>
                {t('Remaining {{n}}', { n: product.remain })} ·{' '}
                {t('Sold {{n}}', { n: product.sold })}
              </span>
            </div>
            <h1 className='min-w-0 text-lg font-semibold [overflow-wrap:anywhere]'>
              {product.name}
            </h1>
            {product.subtitle ? (
              <p className='text-muted-foreground min-w-0 text-xs [overflow-wrap:anywhere]'>
                {marketText(product.subtitle)}
              </p>
            ) : null}
          </div>

          {previewMode ? (
            <div className='@2xl:hidden'>
              <ProductPurchaseCard
                product={product}
                previewMode={previewMode}
                onBuy={() => setBuyOpen(true)}
                onRestock={() => setRestockOpen(true)}
              />
            </div>
          ) : null}

          <div className='flex flex-col gap-5 border-t pt-5'>
            {specs.length > 0 ? (
              <section className='flex flex-col gap-2'>
                <h2 className='text-sm font-semibold'>{t('Specifications')}</h2>
                <SpecsTable specs={specs} previewMode={previewMode} />
              </section>
            ) : null}

            <section className='flex flex-col gap-2'>
              <h2 className='text-sm font-semibold'>
                {t('Product description')}
              </h2>
              {product.description ? (
                <div className='min-w-0 [overflow-wrap:anywhere]'>
                  <Markdown>{marketText(product.description)}</Markdown>
                </div>
              ) : (
                <p className='text-muted-foreground text-xs'>
                  {t('Seller did not fill in the description')}
                </p>
              )}
            </section>

            <section className='flex flex-col gap-2'>
              <h2 className='text-sm font-semibold'>{t('Purchase notes')}</h2>
              {product.purchase_notes ? (
                <div className='min-w-0 text-xs leading-relaxed [overflow-wrap:anywhere] whitespace-pre-wrap'>
                  {marketText(product.purchase_notes)}
                </div>
              ) : (
                <p className='text-muted-foreground text-xs'>
                  {t('Seller did not fill in the purchase notes')}
                </p>
              )}
            </section>

            {faq.length > 0 ? (
              <section className='flex flex-col gap-2'>
                <h2 className='text-sm font-semibold'>{t('FAQ')}</h2>
                <FaqList faq={faq} />
              </section>
            ) : null}

            {gallery.length > 0 ? (
              <section className='flex flex-col gap-2'>
                <h2 className='text-sm font-semibold'>{t('Gallery')}</h2>
                <div
                  className={cn(
                    'grid min-w-0 grid-cols-2 gap-2',
                    previewMode ? '@sm:grid-cols-3' : 'sm:grid-cols-3'
                  )}
                >
                  {keyedRows(gallery).map(({ row: g, key }) => (
                    <figure key={key} className='flex flex-col gap-1'>
                      <img
                        src={g.url}
                        alt={g.caption || product.name}
                        loading='lazy'
                        className='aspect-[4/3] w-full rounded-sm border object-cover'
                      />
                      {g.caption ? (
                        <figcaption className='text-muted-foreground line-clamp-1 text-[10px]'>
                          {g.caption}
                        </figcaption>
                      ) : null}
                    </figure>
                  ))}
                </div>
              </section>
            ) : null}
          </div>
        </div>

        {previewMode ? (
          <div className='hidden min-w-0 @2xl:block'>
            <ProductPurchaseCard
              product={product}
              previewMode={previewMode}
              onBuy={() => setBuyOpen(true)}
              onRestock={() => setRestockOpen(true)}
            />
          </div>
        ) : (
          <div className='hidden min-w-0 lg:block'>
            <ProductPurchaseCard
              product={product}
              previewMode={previewMode}
              onBuy={() => setBuyOpen(true)}
              onRestock={() => setRestockOpen(true)}
            />
          </div>
        )}
      </div>

      {!previewMode ? (
        <div className='bg-background fixed inset-x-0 bottom-0 z-40 border-t px-3 pt-2 pb-[calc(env(safe-area-inset-bottom)+0.5rem)] lg:hidden'>
          <div className='flex items-center justify-between gap-3'>
            <div className='flex flex-col'>
              <span className='text-primary font-mono text-sm font-semibold'>
                {grass(product.price_quota)}
              </span>
              <span className='text-muted-foreground text-[10px]'>
                {t('Remaining {{n}}', { n: product.remain })}
              </span>
            </div>
            <div className='flex flex-1 gap-1.5'>
              <Button
                variant='outline'
                size='sm'
                className='shrink-0 gap-1 px-2 text-[11px]'
                onClick={() => setRestockOpen(true)}
              >
                <PackagePlus className='size-3.5' />
                {t('Restock')}
              </Button>
              <Button
                className='min-w-0 flex-1'
                disabled={product.sold_out}
                onClick={() => setBuyOpen(true)}
              >
                {product.sold_out ? t('Sold out') : t('Buy now')}
              </Button>
            </div>
          </div>
        </div>
      ) : null}

      <BuyDialog product={product} open={buyOpen} onOpenChange={setBuyOpen} />
      <RestockDialog
        product={product}
        open={restockOpen}
        onOpenChange={setRestockOpen}
      />
    </div>
  )
}
