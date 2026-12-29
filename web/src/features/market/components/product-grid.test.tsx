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
import { fireEvent, render } from '@testing-library/react'
import { describe, expect, test, vi } from 'vitest'

import { ProductGrid } from './product-grid'

const products = [
  {
    id: 1,
    name: '一个名字稍微长一点点的测试商品',
    subtitle: '副标题也稍微长一点，用来验证移动端不再只显示一行省略号',
    price_quota: 4000000,
    cover_url: '',
    gallery: '',
    category: 'test',
    sold_out: false,
    is_official: true,
    purchase_limit: 0,
    stock: 10,
    remain: 10,
    sold: 0,
  },
  {
    id: 2,
    name: '已经卖光的测试商品',
    subtitle: '',
    price_quota: 5000,
    cover_url: '',
    gallery: '',
    category: 'test',
    sold_out: true,
    is_official: false,
    purchase_limit: 0,
    stock: 0,
    remain: 0,
    sold: 3,
  },
]

vi.mock('../api', () => ({
  useMarketProducts: () => ({
    data: products,
    isLoading: false,
  }),
}))

describe('ProductGrid catalog layout', () => {
  test('uses an airy card grid with media covers and hover-ready metadata', () => {
    const { container } = render(<ProductGrid onOpen={() => undefined} />)
    const grid = container.querySelector('.mw-market-grid')
    expect(grid).toBeTruthy()
    const card = grid?.querySelector('button.mw-market-card')
    expect(card).toBeTruthy()
    expect(card?.querySelector('.mw-market-card-media')).toBeTruthy()
    expect(card?.textContent).toContain('一个名字稍微长一点点的测试商品')
    expect(card?.textContent).toContain('副标题也稍微长一点')
    expect(card?.querySelector('.mw-market-card-badge.is-official')).toBeTruthy()
    expect(card?.querySelector('.mw-market-card-price')).toBeTruthy()
  })

  test('hides sold-out products by default and reveals them via the stock filter', () => {
    const { container, getByRole } = render(
      <ProductGrid onOpen={() => undefined} />
    )
    expect(container.textContent).not.toContain('已经卖光的测试商品')
    expect(
      getByRole('button', { name: /In stock only/i }).getAttribute('aria-pressed')
    ).toBe('true')

    fireEvent.click(getByRole('button', { name: /Include sold out/i }))

    expect(container.textContent).toContain('已经卖光的测试商品')
    const soldOutCard = container.querySelector('button.mw-market-card.is-soldout')
    expect(soldOutCard).toBeTruthy()
    expect(soldOutCard?.textContent).toContain('Sold out')
    expect(
      getByRole('button', { name: /Include sold out/i }).getAttribute(
        'aria-pressed'
      )
    ).toBe('true')
  })
})