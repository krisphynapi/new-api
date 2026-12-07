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
import { Search, Store } from 'lucide-react'
import { useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'

import { Badge } from '@/components/ui/badge'
import { Card } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { grass } from '../format'
import { cn } from '@/lib/utils'

import type { MarketProduct } from '../api'
import { useMarketProducts } from '../api'

function ProductCard(props: { product: MarketProduct; onOpen: (id: number) => void }) {
  const { t } = useTranslation()
  const p = props.product
  const soldOut = p.sold_out

  return (
    <Card
      role='button'
      tabIndex={0}
      onClick={() => props.onOpen(p.id)}
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === ' ') props.onOpen(p.id)
      }}
      className={cn(
        'market-card-enter group cursor-pointer gap-0 overflow-hidden p-0 transition-all duration-200',
        'hover:border-primary/40 hover:-translate-y-0.5 hover:shadow-lg focus-visible:ring-ring focus-visible:ring-2 focus-visible:outline-none',
        soldOut && 'opacity-70'
      )}
    >
      <div className='bg-muted relative aspect-square overflow-hidden sm:aspect-[16/10]'>
        {p.cover_url ? (
          <img
            src={p.cover_url}
            alt={p.name}
            loading='lazy'
            className='size-full object-cover transition-transform duration-300 group-hover:scale-[1.03]'
          />
        ) : (
          <div className='text-muted-foreground/40 flex size-full items-center justify-center'>
            <Store className='size-10' />
          </div>
        )}
        {soldOut ? (
          <Badge variant='secondary' className='absolute top-2 right-2 text-[10px]'>
            {t('Sold out')}
          </Badge>
        ) : null}
        {p.is_official ? (
          <Badge className='absolute right-2 bottom-2 border-transparent bg-sky-600/90 text-[10px] text-white'>
            {t('Official')}
          </Badge>
        ) : (
          <Badge variant='outline' className='bg-background/85 absolute right-2 bottom-2 text-[10px]'>
            {t('User listing')}
          </Badge>
        )}
        {p.purchase_limit > 0 ? (
          <Badge variant='outline' className='bg-background/80 absolute top-2 left-2 text-[10px]'>
            {t('Limit {{n}} per user', { n: p.purchase_limit })}
          </Badge>
        ) : null}
      </div>

      <div className='flex flex-col gap-1 p-2.5 sm:gap-1.5 sm:p-3'>
        <div className='flex flex-col gap-0.5 sm:flex-row sm:items-start sm:justify-between sm:gap-2'>
          <span className='line-clamp-1 text-xs font-semibold sm:text-sm'>{p.name}</span>
          <span className='text-primary font-mono text-xs font-semibold tabular-nums sm:shrink-0 sm:text-sm'>
            {grass(p.price_quota)}
          </span>
        </div>
        {p.subtitle ? (
          <span className='text-muted-foreground line-clamp-1 text-[11px] sm:text-xs'>{p.subtitle}</span>
        ) : null}
        <div className='text-muted-foreground mt-0.5 flex items-center justify-between text-[10px] sm:text-[11px]'>
          <span>{t('Remaining {{n}}', { n: p.remain })}</span>
          <span>{t('Sold {{n}}', { n: p.sold })}</span>
        </div>
      </div>
    </Card>
  )
}

export function ProductGrid(props: { onOpen: (id: number) => void }) {
  const { t } = useTranslation()
  const [keyword, setKeyword] = useState('')
  const [category, setCategory] = useState('')
  const query = useMarketProducts({ keyword, category })
  const products = query.data ?? []

  const categories = useMemo(() => {
    const set = new Set<string>()
    for (const p of products) {
      if (p.category) set.add(p.category)
    }
    return Array.from(set).slice(0, 8)
  }, [products])

  return (
    <div className='flex flex-col gap-3'>
      <div className='flex flex-col gap-2 sm:flex-row sm:items-center'>
        <div className='relative max-w-sm flex-1'>
          <Search className='text-muted-foreground pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2' />
          <Input
            value={keyword}
            onChange={(e) => setKeyword(e.target.value)}
            placeholder={t('Search products')}
            className='h-8 pl-8 text-xs'
          />
        </div>
        <div className='flex flex-wrap items-center gap-1.5'>
          <button
            type='button'
            onClick={() => setCategory('')}
            className={cn(
              'rounded-full border px-3 py-1 text-xs transition-colors',
              category === ''
                ? 'bg-primary text-primary-foreground border-primary'
                : 'border-border text-muted-foreground hover:text-foreground'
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
                'rounded-full border px-3 py-1 text-xs transition-colors',
                category === c
                  ? 'bg-primary text-primary-foreground border-primary'
                  : 'border-border text-muted-foreground hover:text-foreground'
              )}
            >
              {c}
            </button>
          ))}
        </div>
      </div>

      {query.isLoading ? (
        <div className='text-muted-foreground rounded-lg border border-dashed px-4 py-16 text-center text-xs'>
          {t('Loading...')}
        </div>
      ) : products.length === 0 ? (
        <div className='text-muted-foreground flex flex-col items-center gap-2 rounded-lg border border-dashed px-4 py-16 text-center text-xs'>
          <Store className='size-8 opacity-40' />
          {t('No products yet')}
        </div>
      ) : (
        <div className='grid grid-cols-2 gap-2.5 sm:gap-3 xl:grid-cols-3'>
          {products.map((p, index) => (
            <div key={p.id} style={{ animationDelay: `${Math.min(index, 9) * 35}ms` }}>
              <ProductCard product={p} onOpen={props.onOpen} />
            </div>
          ))}
        </div>
      )}
    </div>
  )
}
