/*
Copyright (C) 2023-2026 QuantumNous

This program is free software: you can redistribute it and/or modify
it under the terms of the GNU Affero General Public License as published by
the Free Software Foundation, either version 3 of the License, or
(at your option) any later version.

This program is distributed in the hope that it will be useful,
but WITHOUT ANY WARRANTY; without even the implied warranty of
MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.  See the
GNU Affero General Public License for more details.

You should have received a copy of the GNU Affero General Public License
along with this program.  If not, see <https://www.gnu.org/licenses/>.
*/
import {
  ArrowUpRight,
  PackageCheck,
  PackageX,
  Search,
  Store,
} from 'lucide-react'
import { useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'

import { Input } from '@/components/ui/input'
import { cn } from '@/lib/utils'

import type { MarketProduct } from '../api'
import { useMarketProducts } from '../api'
import { grass, marketText } from '../format'

function ProductCard(props: {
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
      className={cn('mw-market-card', soldOut && 'is-soldout')}
    >
      <div className='mw-market-card-media'>
        {p.cover_url ? (
          <img
            src={p.cover_url}
            alt={p.name}
            loading='lazy'
            className='mw-market-card-cover'
          />
        ) : (
          <div className='mw-market-card-placeholder'>
            <Store className='size-8' />
            <span>KRISPHYN</span>
          </div>
        )}
        <div className='mw-market-card-badges'>
          <span
            className={cn(
              'mw-market-card-badge',
              p.is_official && 'is-official'
            )}
          >
            {p.is_official ? t('Official') : t('User listing')}
          </span>
          {soldOut ? (
            <span className='mw-market-card-badge is-soldout'>
              {t('Sold out')}
            </span>
          ) : null}
        </div>
        <span className='mw-market-card-open' aria-hidden='true'>
          <ArrowUpRight className='size-4' />
        </span>
      </div>

      <div className='mw-market-card-body'>
        <div className='mw-market-card-kicker'>
          <span>{p.category || 'DIGITAL GOODS'}</span>
          {p.purchase_limit > 0 ? (
            <span>{t('Limit {{n}} per user', { n: p.purchase_limit })}</span>
          ) : null}
        </div>
        <h3 className='mw-market-card-title'>{p.name}</h3>
        {p.subtitle ? (
          <p className='mw-market-card-subtitle'>{marketText(p.subtitle)}</p>
        ) : null}
        <div className='mw-market-card-foot'>
          <span className='mw-market-card-price'>{grass(p.price_quota)}</span>
          <span className='mw-market-card-meta'>
            {t('Remaining {{n}}', { n: p.remain })} ·{' '}
            {t('Sold {{n}}', { n: p.sold })}
          </span>
        </div>
      </div>
    </button>
  )
}

export function ProductGrid(props: {
  onOpen: (id: number) => void
  /** 是否包含已售罄商品；缺省 false = 默认仅看有货 */
  includeSoldOut?: boolean
  onIncludeSoldOutChange?: (next: boolean) => void
}) {
  const { t } = useTranslation()
  const [keyword, setKeyword] = useState('')
  const [category, setCategory] = useState('')
  const [internalIncludeSoldOut, setInternalIncludeSoldOut] = useState(false)
  const includeSoldOut = props.includeSoldOut ?? internalIncludeSoldOut
  const setIncludeSoldOut = (next: boolean) => {
    setInternalIncludeSoldOut(next)
    props.onIncludeSoldOutChange?.(next)
  }
  // 默认不传 stock：接口缺省即仅返回有货商品；切到「含缺货」时显式传 stock=all。
  const query = useMarketProducts(includeSoldOut ? { stock: 'all' } : {})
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
      if (!includeSoldOut && p.sold_out) return false
      if (category && p.category !== category) return false
      if (!needle) return true
      return p.name.toLowerCase().includes(needle)
    })
  }, [allProducts, category, includeSoldOut, keyword])

  const hasFilter = Boolean(keyword.trim() || category)
  const emptyLabel = hasFilter
    ? t('No results found')
    : includeSoldOut
      ? t('No products yet')
      : t('No products in stock')

  return (
    <div className='mw-market-catalog'>
      <div className='mw-market-catalog-bar'>
        <div className='mw-market-search'>
          <Search className='size-4' aria-hidden='true' />
          <Input
            value={keyword}
            onChange={(e) => setKeyword(e.target.value)}
            placeholder={t('Search products')}
            className='h-10 border-0 bg-transparent pl-0 text-sm shadow-none focus-visible:ring-0'
          />
        </div>

        <div className='mw-market-categories'>
          <button
            type='button'
            onClick={() => setCategory('')}
            className={cn('mw-market-cat', category === '' && 'is-active')}
          >
            {t('All')}
          </button>
          {categories.map((c) => (
            <button
              key={c}
              type='button'
              onClick={() => setCategory(category === c ? '' : c)}
              className={cn('mw-market-cat', category === c && 'is-active')}
            >
              {c}
            </button>
          ))}
        </div>

        <div
          className='mw-market-stock-filter'
          role='group'
          aria-label={t('Stock filter')}
        >
          <button
            type='button'
            aria-pressed={!includeSoldOut}
            className={cn(
              'mw-market-stock-chip',
              !includeSoldOut && 'is-active'
            )}
            onClick={() => setIncludeSoldOut(false)}
          >
            <PackageCheck className='size-3.5' aria-hidden='true' />
            {t('In stock only')}
          </button>
          <button
            type='button'
            aria-pressed={includeSoldOut}
            className={cn('mw-market-stock-chip', includeSoldOut && 'is-active')}
            onClick={() => setIncludeSoldOut(true)}
          >
            <PackageX className='size-3.5' aria-hidden='true' />
            {t('Include sold out')}
          </button>
        </div>

        <span className='mw-market-count'>
          {t('{{n}} products', { n: filtered.length })}
        </span>
      </div>

      {query.isLoading ? (
        <div className='mw-market-empty'>{t('Loading...')}</div>
      ) : filtered.length === 0 ? (
        <div className='mw-market-empty'>
          <span className='mw-market-empty-icon'>
            <Store className='size-6' />
          </span>
          {emptyLabel}
          {!hasFilter && !includeSoldOut ? (
            <button
              type='button'
              className='mw-market-cat is-active mw-market-empty-action'
              onClick={() => setIncludeSoldOut(true)}
            >
              {t('Show sold out')}
            </button>
          ) : null}
        </div>
      ) : (
        <div className='mw-market-grid'>
          {filtered.map((p) => (
            <ProductCard
              key={`${category}|${includeSoldOut ? 'all' : 'in'}|${p.id}`}
              product={p}
              onOpen={props.onOpen}
            />
          ))}
        </div>
      )}
    </div>
  )
}