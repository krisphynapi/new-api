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
import { Ban, Loader2, PackagePlus, Save } from 'lucide-react'
import { useEffect, useState } from 'react'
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
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'

import {
  importMarketStock,
  setMarketCopyableStock,
  useInvalidateMarket,
  useMarketStock,
  voidMarketStock,
  type MarketAdminProduct,
} from '../api'

function stockStatusBadge(status: number, t: (key: string) => string) {
  if (status === 0)
    return (
      <Badge variant='outline' className='rounded-sm text-[10px]'>
        {t('Available')}
      </Badge>
    )
  if (status === 1)
    return <Badge className='rounded-sm text-[10px]'>{t('Sold')}</Badge>
  return (
    <Badge variant='secondary' className='rounded-sm text-[10px]'>
      {t('Void')}
    </Badge>
  )
}

export function StockManagerDialog(props: {
  product: MarketAdminProduct | null
  open: boolean
  onOpenChange: (open: boolean) => void
}) {
  const { t } = useTranslation()
  const invalidate = useInvalidateMarket()
  const [text, setText] = useState('')
  const [importing, setImporting] = useState(false)
  const [stockValue, setStockValue] = useState('')
  const [savingStock, setSavingStock] = useState(false)
  const productId = props.open ? (props.product?.id ?? null) : null
  const query = useMarketStock(productId)
  const rows = query.data ?? []
  const product = props.product
  const canImport = product
    ? product.deliver_type === 'text' && product.stock_mode === 'pool'
    : false
  // 文本 + copyable：同一份卡密内容可售 N 份，这里直接设置可售份数。
  const canSetCopyable = product
    ? product.deliver_type === 'text' && product.stock_mode === 'copyable'
    : false

  useEffect(() => {
    if (props.open && product) {
      setStockValue(String(product.remain_stock ?? 0))
    }
  }, [props.open, product?.id, product?.remain_stock])

  const doSaveStock = async () => {
    if (!product) return
    const value = Number(stockValue || 0)
    if (!Number.isFinite(value) || value < 0 || value > 100000) {
      toast.error(t('Stock quantity must be between 0 and 100000'))
      return
    }
    setSavingStock(true)
    try {
      await setMarketCopyableStock(product.id, Math.trunc(value))
      toast.success(t('Stock updated'))
      void invalidate()
    } catch (error) {
      toast.error(error instanceof Error ? error.message : t('Operation failed'))
    } finally {
      setSavingStock(false)
    }
  }

  const doImport = async () => {
    if (!product) return
    const payload = text.trim()
    if (!payload) {
      toast.error(t('Nothing to import'))
      return
    }
    const count = payload.split('\n').filter((line) => line.trim()).length
    if (count > 2000) {
      toast.error(t('Up to 2000 lines per import'))
      return
    }
    setImporting(true)
    try {
      const res = await importMarketStock(product.id, payload)
      toast.success(
        t('Imported {{imported}}, duplicated {{duplicated}}', {
          imported: res.imported,
          duplicated: res.duplicated,
        })
      )
      setText('')
      void invalidate()
    } catch (error) {
      toast.error(error instanceof Error ? error.message : t('Import failed'))
    } finally {
      setImporting(false)
    }
  }

  const doVoid = async (itemId: number) => {
    try {
      await voidMarketStock(itemId)
      toast.success(t('Voided'))
      void invalidate()
    } catch (error) {
      toast.error(
        error instanceof Error ? error.message : t('Operation failed')
      )
    }
  }

  return (
    <Dialog open={props.open} onOpenChange={props.onOpenChange}>
      <DialogContent className='flex max-h-[88vh] flex-col sm:max-w-2xl'>
        <DialogHeader>
          <DialogTitle className='text-base'>
            {product?.name} · {t('Stock')}
          </DialogTitle>
          <DialogDescription className='text-xs'>
            {t('On hand')}: {product?.remain_stock ?? 0} · {t('Sold')}:{' '}
            {product?.sold ?? 0} ·{' '}
            {product?.stock_mode === 'copyable'
              ? t('Same content, sell N copies')
              : product?.deliver_type === 'quota_redemption'
                ? t('Quota redemption code')
                : t('One code per stock line')}
          </DialogDescription>
        </DialogHeader>

        <div className='flex min-h-0 flex-1 flex-col gap-3'>
          {canSetCopyable ? (
            <div className='flex shrink-0 flex-col gap-1.5'>
              <div className='flex items-end gap-2'>
                <div className='flex min-w-0 flex-1 flex-col gap-1'>
                  <span className='text-xs font-medium'>
                    {t('Stock on hand')}
                  </span>
                  <Input
                    value={stockValue}
                    inputMode='numeric'
                    className='h-9'
                    onChange={(e) =>
                      setStockValue(e.target.value.replace(/[^\d]/g, ''))
                    }
                  />
                </div>
                <Button
                  type='button'
                  size='sm'
                  className='h-9 gap-1.5'
                  disabled={savingStock}
                  onClick={() => void doSaveStock()}
                >
                  {savingStock ? (
                    <Loader2 className='size-3.5 animate-spin' />
                  ) : (
                    <Save className='size-3.5' />
                  )}
                  {t('Save')}
                </Button>
              </div>
              <span className='text-muted-foreground text-[10px]'>
                {t('Number of copies available for sale')}
              </span>
            </div>
          ) : canImport ? (
            <div className='flex shrink-0 flex-col gap-2'>
              <Textarea
                value={text}
                onChange={(e) => setText(e.target.value)}
                placeholder={t('One code per line')}
                className='min-h-[92px] font-mono text-xs'
              />
              <div className='flex items-center justify-between'>
                <span className='text-muted-foreground text-[10px]'>
                  {t('Duplicated lines are skipped automatically')}
                </span>
                <Button
                  type='button'
                  size='sm'
                  className='gap-1.5'
                  disabled={importing}
                  onClick={() => void doImport()}
                >
                  {importing ? (
                    <Loader2 className='size-3.5 animate-spin' />
                  ) : (
                    <PackagePlus className='size-3.5' />
                  )}
                  {t('Import stock')}
                </Button>
              </div>
            </div>
          ) : (
            <div className='text-muted-foreground shrink-0 rounded-md border border-dashed px-3 py-2 text-[11px]'>
              {product?.deliver_type === 'file'
                ? t(
                    'File products deliver the uploaded file; no stock import needed'
                  )
                : product?.deliver_type === 'quota_redemption'
                  ? t(
                      'Quota codes are generated at purchase time; no stock import needed'
                    )
                  : t('This stock mode does not accept imported codes')}
            </div>
          )}

          {!canSetCopyable ? (
          <div className='min-h-0 flex-1 overflow-y-auto rounded-md border'>
            {query.isLoading ? (
              <div className='text-muted-foreground py-8 text-center text-xs'>
                {t('Loading...')}
              </div>
            ) : rows.length === 0 ? (
              <div className='text-muted-foreground py-8 text-center text-xs'>
                {t('No stock yet')}
              </div>
            ) : (
              <div className='divide-y'>
                {rows.map((row) => (
                  <div
                    key={row.id}
                    className='flex items-center gap-2 px-2.5 py-1.5'
                  >
                    <span className='text-muted-foreground w-10 shrink-0 font-mono text-[10px]'>
                      #{row.id}
                    </span>
                    <span className='min-w-0 flex-1 truncate font-mono text-[11px]'>
                      {row.preview}
                    </span>
                    {stockStatusBadge(row.status, t)}
                    {row.status === 0 ? (
                      <Button
                        type='button'
                        variant='ghost'
                        size='icon'
                        className='size-6 shrink-0'
                        onClick={() => void doVoid(row.id)}
                      >
                        <Ban className='size-3.5' />
                      </Button>
                    ) : null}
                  </div>
                ))}
              </div>
            )}
          </div>
          ) : null}
        </div>
      </DialogContent>
    </Dialog>
  )
}
