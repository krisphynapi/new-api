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
import { render } from '@testing-library/react'
import { describe, expect, test, vi } from 'vitest'

import { ProductGrid } from './product-grid'

vi.mock('../api', () => ({
  useMarketProducts: () => ({
    data: [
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
    ],
    isLoading: false,
  }),
}))

describe('ProductGrid catalog layout', () => {
  test('uses compact flat rows with 4:3 thumbnails instead of large animated cards', () => {
    const { container } = render(<ProductGrid onOpen={() => undefined} />)
    const grid = container.querySelector('.grid')
    expect(grid?.className).toContain('grid-cols-1')
    expect(grid?.className).toContain('xl:grid-cols-2')
    expect(grid?.className).toContain('gap-px')
    expect(container.querySelector('.aspect-\\[4\\/3\\]')).toBeTruthy()
    expect(container.querySelector('.aspect-\\[16\\/10\\]')).toBeFalsy()
    expect(container.querySelector('.line-clamp-2')).toBeTruthy()
    expect(container.querySelector('.rounded-full')).toBeFalsy()
    expect(container.querySelector('.shadow-lg')).toBeFalsy()
    expect(container.querySelector('.market-card-enter')).toBeFalsy()
  })
})
