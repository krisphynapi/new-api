import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import {
  createMemoryHistory,
  createRootRoute,
  createRouter,
  RouterProvider,
} from '@tanstack/react-router'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, expect, test, vi } from 'vitest'

import { useAuthStore } from '@/stores/auth-store'

import { MarketPage } from '..'

afterEach(() => {
  useAuthStore.getState().auth.reset()
  vi.restoreAllMocks()
})

async function renderMarket(role: number) {
  vi.spyOn(window, 'scrollTo').mockImplementation(() => {})
  useAuthStore.getState().auth.setUser({ id: 1, username: 'buyer', role })
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false, gcTime: 0 } },
  })
  client.setQueryData(['market-inbox-summary'], { total: 120, admin: 3 })
  client.setQueryData(['market-products', {}], [])
  client.setQueryData(['market-orders', 1, undefined], { items: [], total: 0 })
  const router = createRouter({
    routeTree: createRootRoute({ component: MarketPage }),
    history: createMemoryHistory({ initialEntries: ['/'] }),
  })
  await router.load()
  render(
    <QueryClientProvider client={client}>
      <RouterProvider router={router} />
    </QueryClientProvider>
  )
  await screen.findByText('No products in stock')
}

test('uses segmented tabs and lets extra admin tabs wrap on narrow screens', async () => {
  await renderMarket(100)
  const list = screen.getByRole('tablist', { name: 'Market' })
  expect(list).toHaveAttribute('data-variant', 'default')
  expect(list).toHaveClass(
    'max-w-full',
    'flex-wrap',
    'group-data-horizontal/tabs:h-auto'
  )
  expect(
    screen.getByRole('tab', { name: /All products/, selected: true })
  ).toHaveTextContent('99+')
  expect(screen.getByRole('tab', { name: /Admin/ })).toHaveTextContent('3')
})

test('lets buyers switch to orders by keyboard without exposing the admin tab', async () => {
  const user = userEvent.setup()
  await renderMarket(1)
  expect(screen.queryByRole('tab', { name: /Admin/ })).not.toBeInTheDocument()
  await user.tab()
  expect(screen.getByRole('tab', { name: /All products/ })).toHaveFocus()
  await user.keyboard('{ArrowRight}{Enter}')
  expect(
    screen.getByRole('tab', { name: 'My orders', selected: true })
  ).toHaveFocus()
  expect(await screen.findByText('No orders yet')).toBeVisible()
})
