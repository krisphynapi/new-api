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
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, test, vi } from 'vitest'

import { OrdersPanel } from '../orders-panel'

const LONG_PRODUCT_NAME =
  'work buddy集合包超长商品名称用于验证订单详情在窄屏下不会溢出'

vi.mock('../../api', () => ({
  useMyMarketOrders: () => ({
    isLoading: false,
    data: {
      items: [
        {
          id: 601,
          trade_no: 'MK20261225164314IKpsTs',
          user_id: 7,
          product_id: 9,
          product_name: LONG_PRODUCT_NAME,
          quantity: 1,
          unit_price: 1000,
          total_price: 1000,
          status: 1,
          remark: '',
          created_at: 1798216994,
          refunded_at: 0,
        },
      ],
      total: 1,
      page: 1,
      page_size: 20,
    },
  }),
  useMyMarketOrderDetail: (id: number | null) => ({
    data:
      id === 601
        ? {
            order: {
              id: 601,
              trade_no: 'MK20261225164314IKpsTs',
              user_id: 7,
              product_id: 9,
              product_name: LONG_PRODUCT_NAME,
              quantity: 1,
              unit_price: 1000,
              total_price: 1000,
              status: 1,
              remark: '',
              created_at: 1798216994,
              refunded_at: 0,
            },
            deliver_type: 'text',
            file_name: '',
            items: [
              {
                id: 1,
                content:
                  'LONG-DELIVERY-CODE-WITHOUT-BREAKS-ABCDEFGHIJKLMNOPQRSTUVWXYZ',
                revoked: false,
                files: [
                  {
                    name: 'wb2api-panel-v1.13.0-windows-amd64-long-file-name.zip',
                    size: 3512729,
                    download_url: '/api/market/files/1',
                  },
                ],
              },
            ],
          }
        : undefined,
    isLoading: false,
    refetch: vi.fn(),
  }),
  listMyMarketAfterSales: vi.fn().mockResolvedValue([]),
  createMarketAfterSale: vi.fn(),
  getMarketAfterSale: vi.fn(),
  postMarketAfterSaleMessage: vi.fn(),
}))

describe('OrdersPanel order detail layout', () => {
  test('constrains the detail dialog and long content to the narrow viewport', async () => {
    const user = userEvent.setup()
    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    })
    render(
      <QueryClientProvider client={queryClient}>
        <OrdersPanel />
      </QueryClientProvider>
    )

    await user.click(screen.getByRole('button', { name: 'View delivery' }))
    const dialog = await screen.findByRole('dialog')
    expect(dialog).toHaveClass(
      'min-w-0',
      'grid-cols-[minmax(0,1fr)]',
      'overflow-x-hidden'
    )
    const productName = within(dialog).getByText(LONG_PRODUCT_NAME)
    expect(productName).toHaveClass('min-w-0', 'break-words')
    const code = within(dialog).getByText(
      'LONG-DELIVERY-CODE-WITHOUT-BREAKS-ABCDEFGHIJKLMNOPQRSTUVWXYZ'
    )
    expect(code).toHaveClass('min-w-0', 'flex-1')
    expect(code.parentElement).toHaveClass('min-w-0')
  })
})
