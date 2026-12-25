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
import { Search, Store } from 'lucide-react'
import { useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'

import { Input } from '@/components/ui/input'
import { cn } from '@/lib/utils'

import type { MarketProduct } from '../api'
import { useMarketProducts } from '../api'
import { grass, marketText } from '../format'

function ProductRow(props: {
  product: MarketProduct
  onOpen: (id: number) => void
}) {
  const { t } = useTranslation()
  const p = props.product
  const soldOut = p.sold_out

  return (
    <button
      type='button'
      onClick={() => props.onOpen(p.id)}
      className={cn(
        'bg-card group flex w-full items-start gap-3 px-3 py-3 text-left transition-colors hover:bg-muted/40 focus-visible:bg-muted/40 focus-visible:ring-ring focus-visible:ring-2 focus-visible:ring-inset focus-visible:outline-none sm:gap-4 sm:px-4',
        soldOut && 'opacity-65'
      )}
    >
      <div className='bg-muted relative aspect-[4/3] w-[72px] shrink-0 overflow-hidden rounded-sm border sm:w-24'>
        {p.cover_url ? (
          <img
            src={p.cover_url}
            alt={p.name}
            loading='lazy'
            className='size-full object-cover'
          />
        ) : (
          <div className='text-muted-foreground/40 flex size-full items-center justify-center'>
            <Store className='size-6' />
          </div>
        )}
      </div>

      <div className='flex min-w-0 flex-1 flex-col'>
        <div className='flex items-start justify-between gap-3'>
          <div className='min-w-0 flex-1'>
            <div className='flex flex-wrap items-center gap-x-2 gap-y-0.5'>
              <span className='line-clamp-2 min-w-0 text-sm font-medium [overflow-wrap:anywhere] sm:line-clamp-1'>
                {p.name}
              </span>
              <span className='text-muted-foreground shrink-0 text-[10px]'>
                {p.is_official ? t('Official') : t('User listing')}
              </span>
              {soldOut ? (
                <span className='text-muted-foreground shrink-0 text-[10px]'>
                  {t('Sold out')}
                </span>
              ) : null}
              {p.purchase_limit > 0 ? (
                <span className='text-muted-foreground shrink-0 text-[10px]'>
                  {t('Limit {{n}} per user', { n: p.purchase_limit })}
                </span>
              ) : null}
            </div>
            {p.subtitle ? (
              <p className='text-muted-foreground mt-1 line-clamp-1 text-xs [overflow-wrap:anywhere]'>
                {marketText(p.subtitle)}
              </p>
            ) : null}
          </div>
          <span className='text-primary shrink-0 font-mono text-sm font-semibold tabular-nums'>
            {grass(p.price_quota)}
          </span>
        </div>

        <div className='text-muted-foreground mt-1.5 flex flex-wrap items-center gap-x-2.5 gap-y-0.5 text-[11px] tabular-nums'>
          {p.category ? (
            <span className='min-w-0 truncate'>{p.category}</span>
          ) : null}
          <span>{t('Remaining {{n}}', { n: p.remain })}</span>
          <span>{t('Sold {{n}}', { n: p.sold })}</span>
        </div>
      </div>
    </button>
  )
}

export function ProductGrid(props: { onOpen: (id: number) => void }) {
  const { t } = useTranslation()
  const [keyword, setKeyword] = useState('')
  const [category, setCategory] = useState('')
  const query = useMarketProducts({})
  const allProducts = query.data ?? []

  const categories = useMemo(() => {
    const set = new Set<string>()
    for (const p of allProducts) {
      if (p.category) set.add(p.category)
    }
    return Array.from(set)
  }, [allProducts])

  const filtered = useMemo(() => {
    const needle = keyword.trim().toLowerCase()
    return allProducts.filter((p) => {
      if (category && p.category !== category) return false
      if (!needle) return true
      return p.name.toLowerCase().includes(needle)
    })
  }, [allProducts, category, keyword])

  const hasFilter = Boolean(keyword.trim() || category)

  return (
    <div className='flex flex-col gap-3'>
      <div className='flex flex-col gap-2.5 sm:flex-row sm:items-center sm:gap-3'>
        <div className='relative w-full sm:max-w-xs'>
          <Search className='text-muted-foreground pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2' />
          <Input
            value={keyword}
            onChange={(e) => setKeyword(e.target.value)}
            placeholder={t('Search products')}
            className='h-8 rounded-md pl-8 text-xs'
          />
        </div>

        <div className='flex min-w-0 flex-1 items-center gap-3'>
          <div className='flex min-w-0 flex-1 items-center gap-4 overflow-x-auto border-b'>
            <button
              type='button'
              onClick={() => setCategory('')}
              className={cn(
                'relative shrink-0 pb-2 text-xs whitespace-nowrap transition-colors',
                category === ''
                  ? 'text-foreground after:bg-foreground font-medium after:absolute after:inset-x-0 after:-bottom-px after:h-px'
                  : 'text-muted-foreground hover:text-foreground'
              )}
            >
              {t('All')}
            </button>
            {categories.map((c) => (
              <button
                key={c}
                type='button'
                onClick={() => setCategory(category === c ? '' : c)}
                className={cn(
                  'relative shrink-0 pb-2 text-xs whitespace-nowrap transition-colors',
                  category === c
                    ? 'text-foreground after:bg-foreground font-medium after:absolute after:inset-x-0 after:-bottom-px after:h-px'
                    : 'text-muted-foreground hover:text-foreground'
                )}
              >
                {c}
              </button>
            ))}
          </div>
          <span className='text-muted-foreground shrink-0 font-mono text-[11px] tabular-nums'>
            {t('{{n}} products', { n: filtered.length })}
          </span>
        </div>
      </div>

      <div className='bg-card overflow-hidden rounded-md border'>
        {query.isLoading ? (
          <div className='text-muted-foreground px-4 py-16 text-center text-xs'>
            {t('Loading...')}
          </div>
        ) : filtered.length === 0 ? (
          <div className='text-muted-foreground flex flex-col items-center gap-2 px-4 py-16 text-center text-xs'>
            <Store className='size-7 opacity-40' />
            {hasFilter ? t('No results found') : t('No products yet')}
          </div>
        ) : (
          <div className='bg-border grid grid-cols-1 gap-px xl:grid-cols-2'>
            {filtered.map((p) => (
              <ProductRow key={p.id} product={p} onOpen={props.onOpen} />
            ))}
          </div>
        )}
      </div>
    </div>
  )
}
