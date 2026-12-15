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
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render, screen } from '@testing-library/react'
import { describe, expect, test, vi } from 'vitest'

import type { MarketProduct } from '../../api'
import { ProductDetailPage } from '../product-detail'

vi.mock('../../api', () => ({
  createMarketRestockRequest: vi.fn(),
  purchaseMarketProduct: vi.fn(),
  useMarketProduct: () => ({ data: undefined, isLoading: false }),
}))

vi.mock('@/hooks/use-status', () => ({ useStatus: () => ({ status: undefined }) }))

const product: MarketProduct = {
  id: 9001,
  name: 'Long product name with an unbroken token ABCDEFGHIJKLMNOPQRSTUVWXYZ',
  subtitle: 'A long subtitle that should wrap inside a narrow preview dialog',
  description: 'A long product description for dialog layout regression coverage.',
  cover_url: '',
  gallery: '',
  specs: JSON.stringify([
    {
      k: 'A long specification label that needs to wrap',
      v: 'An unbroken specification token ABCDEFGHIJKLMNOPQRSTUVWXYZ',
    },
  ]),
  faq: '',
  purchase_notes: '',
  category: 'layout test',
  price_quota: 4_000_000,
  deliver_type: 'text',
  stock_mode: 'pool',
  quota_per_code: 0,
  purchase_limit: 0,
  visible_groups: '',
  success_tips: '',
  remain_stock: 8,
  file_name: '',
  file_size: 0,
  sort_order: 0,
  status: 1,
  remain: 8,
  sold: 12,
  sold_out: false,
  is_official: true,
  force_off: 0,
  seller_user_id: 0,
  audit_status: 1,
}

describe('ProductDetailPage preview layout', () => {
  test('uses container breakpoints and keeps the preview purchase card in the narrow content flow', () => {
    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    })
    const { container } = render(
      <QueryClientProvider client={queryClient}>
        <ProductDetailPage
          productId={product.id}
          previewProduct={product}
          onBack={() => undefined}
        />
      </QueryClientProvider>
    )

    const detail = container.querySelector('.overflow-y-auto')
    const layout = detail?.querySelector(':scope > .grid')
    const heading = screen.getByRole('heading', { level: 1, name: product.name })
    const purchaseCards = screen.getAllByText('Preview mode · buying disabled')

    expect(detail).toBeInTheDocument()
    expect(layout).toHaveClass('@2xl:grid-cols-[minmax(0,1fr)_320px]')
    expect(layout).not.toHaveClass('lg:grid-cols-[minmax(0,1fr)_320px]')
    expect(heading).toBeInTheDocument()
    expect(purchaseCards).toHaveLength(2)
    for (const purchaseCard of purchaseCards) {
      expect(purchaseCard.closest('button')).toBeDisabled()
    }
    expect(container.querySelector('.fixed.inset-x-0.bottom-0')).not.toBeInTheDocument()
    expect(detail?.textContent).toContain('An unbroken specification token ABCDEFGHIJKLMNOPQRSTUVWXYZ')
  })
})
