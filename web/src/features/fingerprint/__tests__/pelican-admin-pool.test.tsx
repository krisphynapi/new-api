import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'

import { PelicanAdminPool } from '../components/pelican-admin-pool'
import {
  createPelicanPoolItem,
  deletePelicanPoolItem,
  listPelicanPoolItems,
  updatePelicanPoolItem,
  type PelicanPoolItem,
} from '../pelican-api'

vi.mock('../pelican-api', () => ({
  listPelicanPoolItems: vi.fn(),
  createPelicanPoolItem: vi.fn(),
  updatePelicanPoolItem: vi.fn(),
  deletePelicanPoolItem: vi.fn(),
}))

const items: PelicanPoolItem[] = [
  {
    id: 1,
    category: 'subject',
    name: '鳄鱼',
    hint: '',
    unit: '一只',
    enabled: true,
    sort: 1,
    is_builtin: true,
    last_used_at: 0,
    created_at: 1,
    updated_at: 1,
  },
  {
    id: 2,
    category: 'style',
    name: '复古海报',
    hint: '复古配色',
    unit: '',
    enabled: true,
    sort: 1,
    is_builtin: true,
    last_used_at: 0,
    created_at: 1,
    updated_at: 1,
  },
  {
    id: 3,
    category: 'scene',
    name: '海边公路',
    hint: '海岸线',
    unit: '',
    enabled: true,
    sort: 1,
    is_builtin: true,
    last_used_at: 0,
    created_at: 1,
    updated_at: 1,
  },
]

let client: QueryClient

beforeEach(() => {
  client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  vi.mocked(listPelicanPoolItems).mockResolvedValue(items)
  vi.mocked(updatePelicanPoolItem).mockImplementation(async (id, payload) => ({
    ...items.find((item) => item.id === id)!,
    ...payload,
  }))
  vi.mocked(createPelicanPoolItem).mockImplementation(async (payload) => ({
    ...items[0],
    id: 99,
    name: payload.name,
    hint: payload.hint,
    unit: payload.unit ?? '',
    is_builtin: false,
  }))
  vi.mocked(deletePelicanPoolItem).mockResolvedValue(1)
})

afterEach(() => {
  cleanup()
  client.clear()
  vi.clearAllMocks()
})

function renderPool() {
  return render(
    <QueryClientProvider client={client}>
      <PelicanAdminPool />
    </QueryClientProvider>
  )
}

test('pool manager lists all three pools, toggles an item and adds a custom subject', async () => {
  const user = userEvent.setup()
  renderPool()

  expect(await screen.findByText('Characters & animals')).toBeInTheDocument()
  expect(screen.getByText('Visual styles')).toBeInTheDocument()
  expect(screen.getByText('Scenes')).toBeInTheDocument()
  expect(screen.getByText('Possible combinations: 1')).toBeInTheDocument()

  await user.click(screen.getAllByRole('switch')[0])
  await waitFor(() =>
    expect(updatePelicanPoolItem).toHaveBeenCalledWith(1, { enabled: false })
  )

  await user.click(
    screen.getAllByRole('button', { name: 'Add custom item' })[0]
  )
  await user.type(screen.getByLabelText('Item name'), '水豚')
  await user.click(screen.getByRole('button', { name: 'Save' }))
  await waitFor(() =>
    expect(createPelicanPoolItem).toHaveBeenCalledWith({
      category: 'subject',
      name: '水豚',
      hint: '',
      unit: '一只',
    })
  )
})
