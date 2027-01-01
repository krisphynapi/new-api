import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import {
  within,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, expect, it, vi } from 'vitest'

import { api } from '@/lib/api'
import { ROLE } from '@/lib/roles'
import { useAuthStore } from '@/stores/auth-store'

import { ReceiptLedger } from '../components/receipt-ledger'
import { monthOf, shanghai } from '../lib/receipt'

vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}))
afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  useAuthStore.getState().auth.reset()
})

const item = {
  id: 9,
  kind: 'wechat',
  amount_fen: 1234,
  server_fen: 0,
  voided: false,
  actor: 1,
  occurred_at: 1740000000,
  has_image: true,
  note: 'test payment',
}
function response(
  write: boolean,
  items: unknown[] = [],
  settled = 0,
  overrides: { opening?: number; month?: string } = {}
) {
  const totals = {
    epay: 100000,
    private: 1234,
    adjustments: 10,
    upstream: 20000,
    server: 3000,
    promotion: 0,
    other: 0,
    settled,
  }
  return {
    data: {
      success: true,
      data: {
        opening: 1700000000,
        month: monthOf(),
        ...overrides,
        period_id: 2,
        current_period_id: 2,
        period_start: 1700000000,
        period_end: 0,
        closed: false,
        close_note: '',
        periods: [
          { id: 2, started_at: 1700000000, closed_at: 0, close_note: '' },
          {
            id: 1,
            started_at: 1690000000,
            closed_at: 1700000000,
            close_note: '',
          },
        ],
        can_write: write,
        totals,
        year: totals,
        items,
        more: false,
      },
    },
  }
}
function show(canWrite = true) {
  useAuthStore.getState().auth.setUser({
    id: 1,
    username: 'operator',
    role: ROLE.ADMIN,
    permissions: {
      admin_permissions: {
        billing_order: { order_read: true, order_write: canWrite },
      },
    },
  })
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  })
  render(
    <QueryClientProvider client={client}>
      <ReceiptLedger />
    </QueryClientProvider>
  )
  return userEvent.setup()
}
it('keeps ledger actions unavailable to readers and shows the current net estimate', async () => {
  vi.spyOn(api, 'get').mockResolvedValue(response(false))
  show()
  expect(await screen.findByText('No records')).toBeTruthy()
  expect(screen.queryByRole('button', { name: /Record income/ })).toBeNull()
  expect(screen.queryByRole('button', { name: /Record expense/ })).toBeNull()
  expect(screen.queryByRole('button', { name: 'Close period' })).toBeNull()
  expect(screen.getByText('Estimated net income')).toBeTruthy()
  expect(screen.getByText('¥1,012.34')).toBeTruthy()
})
it('hides all write controls for an order reader even if ledger data says it is writable', async () => {
  vi.spyOn(api, 'get').mockResolvedValue(response(true, [item]))
  show(false)

  expect(await screen.findByText('test payment')).toBeVisible()
  expect(
    screen.getByRole('button', { name: 'Payment screenshot' })
  ).toBeVisible()
  for (const name of [
    /Record income/,
    /Record expense/,
    'Edit',
    'Void',
    'Close period',
  ]) {
    expect(screen.queryByRole('button', { name })).not.toBeInTheDocument()
  }
})
it('records an individual expense and keeps it in the selected ledger period', async () => {
  const get = vi.spyOn(api, 'get').mockResolvedValue(response(true, [], 1))
  const post = vi
    .spyOn(api, 'post')
    .mockResolvedValue({ data: { success: true } })
  const user = show()
  expect(await screen.findByText('¥782.24')).toBeTruthy()
  await user.click(screen.getByRole('button', { name: 'Expenses' }))
  await waitFor(() =>
    expect((get.mock.lastCall?.[1]?.params as { filter: string })?.filter).toBe(
      'expense'
    )
  )
  await user.click(
    await screen.findByRole('button', { name: /Record expense/ })
  )
  await user.type(screen.getByLabelText('Amount (CNY)'), '12.34')
  await user.click(screen.getByRole('button', { name: 'Upstream costs' }))
  await user.click(screen.getByRole('button', { name: 'Save' }))
  await waitFor(() =>
    expect(post.mock.calls[0]?.[1]).toMatchObject({
      kind: 'upstream',
      amount_fen: 1234,
    })
  )
})
it('defaults a new entry to now even when the open period started in an earlier month', async () => {
  const opening = 1579000000
  const get = vi
    .spyOn(api, 'get')
    .mockResolvedValue(response(true, [], 0, { opening, month: '2020-01' }))
  const post = vi
    .spyOn(api, 'post')
    .mockResolvedValue({ data: { success: true } })
  const user = show()
  await screen.findByText('¥782.24')
  await user.click(screen.getByRole('button', { name: 'Expenses' }))
  await waitFor(() =>
    expect((get.mock.lastCall?.[1]?.params as { filter: string })?.filter).toBe(
      'expense'
    )
  )
  await user.click(
    await screen.findByRole('button', { name: /Record expense/ })
  )
  const received = screen.getByLabelText('Transaction time') as HTMLInputElement
  expect(received.value.startsWith(monthOf())).toBe(true)
  expect(received.value).not.toBe(shanghai(opening))
  await user.type(screen.getByLabelText('Amount (CNY)'), '12.34')
  await user.click(screen.getByRole('button', { name: 'Upstream costs' }))
  const before = Math.floor(Date.now() / 1000)
  await user.click(screen.getByRole('button', { name: 'Save' }))
  await waitFor(() => expect(post).toHaveBeenCalledTimes(1))
  const occurredAt = (post.mock.calls[0]?.[1] as { occurred_at: number })
    .occurred_at
  expect(occurredAt).toBeGreaterThanOrEqual(before - 5)
  expect(occurredAt).toBeLessThanOrEqual(Math.ceil(Date.now() / 1000) + 1)
  expect(occurredAt).toBeGreaterThan(opening + 30 * 86400)
})
it('confirms a manual close with a note before starting the next period', async () => {
  vi.spyOn(api, 'get').mockResolvedValue(response(true))
  const post = vi
    .spyOn(api, 'post')
    .mockResolvedValue({ data: { success: true } })
  const user = show()
  await user.click(await screen.findByRole('button', { name: 'Close period' }))
  const dialog = await screen.findByRole('alertdialog')
  await user.type(
    within(dialog).getByLabelText('Period note'),
    'Mid-cycle review'
  )
  await user.click(
    within(dialog).getByRole('button', { name: 'Close and start new period' })
  )
  await waitFor(() => expect(post).toHaveBeenCalledTimes(1))
  expect(post.mock.calls[0]?.[0]).toBe('/api/subscription/admin/ledger/close')
  expect(post.mock.calls[0]?.[1]).toMatchObject({ note: 'Mid-cycle review' })
  expect(post.mock.calls[0]?.[1]).toHaveProperty('submission')
})
it('selects a closed period and switches to the read-only archive', async () => {
  const get = vi.spyOn(api, 'get').mockResolvedValue(response(true, [item]))
  const user = show()
  await screen.findByText('test payment')
  await user.click(screen.getByRole('combobox', { name: 'Accounting period' }))
  await user.click(await screen.findByText(/Closed period/))
  await waitFor(() =>
    expect(
      (get.mock.lastCall?.[1]?.params as { period_id: number })?.period_id
    ).toBe(1)
  )
  await user.click(screen.getByRole('button', { name: 'Archived ledger' }))
  await waitFor(() =>
    expect((get.mock.lastCall?.[1]?.params as { filter: string })?.filter).toBe(
      'archive'
    )
  )
  expect(
    (screen.getByLabelText('Month') as HTMLInputElement).value
  ).toBeTruthy()
  expect(await screen.findByText('test payment')).toBeTruthy()
  expect(screen.queryByRole('button', { name: 'Edit' })).toBeNull()
  expect(screen.queryByRole('button', { name: 'Record income' })).toBeNull()
})
it('rejects excess precision and keeps the amount after a rejected save, then records cents once', async () => {
  const post = vi
    .spyOn(api, 'post')
    .mockResolvedValueOnce({
      data: { success: false, message: 'Failed to save' },
    })
    .mockResolvedValue({ data: { success: true, data: 1 } })
  vi.spyOn(api, 'get').mockResolvedValue(response(true))
  const user = show()
  await user.click(await screen.findByRole('button', { name: /Record income/ }))
  const amount = screen.getByLabelText('Amount (CNY)')
  await user.type(amount, '12.345')
  const save = screen.getByRole('button', { name: 'Save' })
  await user.click(save)
  expect(await screen.findByRole('alert')).toBeTruthy()
  expect(post).not.toHaveBeenCalled()
  await user.clear(amount)
  await user.type(amount, '12.34')
  await user.click(screen.getByRole('button', { name: 'Alipay' }))
  await user.click(save)
  await waitFor(() => expect(post).toHaveBeenCalledTimes(1))
  await waitFor(() => expect(save.hasAttribute('disabled')).toBe(false))
  expect((amount as HTMLInputElement).value).toBe('12.34')
  await user.click(save)
  await waitFor(() =>
    expect(screen.queryByRole('button', { name: 'Save' })).toBeNull()
  )
  expect(post.mock.calls[1][1]).toEqual(post.mock.calls[0][1])
  expect(post.mock.calls[1][1]).toMatchObject({
    kind: 'alipay',
    amount_fen: 1234,
  })
})

it('rejects the second before opening and keeps the first valid second', async () => {
  vi.spyOn(api, 'get').mockResolvedValue(response(true))
  const post = vi
    .spyOn(api, 'post')
    .mockResolvedValue({ data: { success: true } })
  const user = show()
  await user.click(await screen.findByRole('button', { name: /Record income/ }))
  await user.type(screen.getByLabelText('Amount (CNY)'), '1')
  const input = screen.getByLabelText('Transaction time')
  const save = screen.getByRole('button', { name: 'Save' })
  fireEvent.change(input, { target: { value: '2023-11-15T06:13:19' } })
  await user.click(save)
  expect(post).not.toHaveBeenCalled()
  expect(await screen.findByRole('alert')).toHaveTextContent(
    '2023-11-15 06:13:20'
  )
  fireEvent.change(input, { target: { value: '2023-11-15T06:13:20' } })
  await user.click(save)
  await waitFor(() =>
    expect(post.mock.calls[0]?.[1]).toMatchObject({ occurred_at: 1700000000 })
  )
})

it('opens private proof on demand and only voids after confirmation', async () => {
  const get = vi
    .spyOn(api, 'get')
    .mockResolvedValueOnce(response(true, [item]))
    .mockResolvedValueOnce({ data: new Blob(['proof'], { type: 'image/png' }) })
    .mockResolvedValue(response(true))
  const post = vi
    .spyOn(api, 'post')
    .mockResolvedValue({ data: { success: true, data: 9 } })
  const user = show()
  vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:proof')
  vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {})

  await screen.findByText('test payment')
  expect(get).toHaveBeenCalledTimes(1)
  await user.click(screen.getByRole('button', { name: 'Payment screenshot' }))
  const image = await screen.findByRole('img', { name: 'Payment screenshot' })
  expect(image.getAttribute('src')).toBe('blob:proof')
  await user.keyboard('{Escape}')
  await waitFor(() =>
    expect(screen.queryByRole('img', { name: 'Payment screenshot' })).toBeNull()
  )
  await user.click(screen.getByRole('button', { name: 'Void' }))
  expect(post).not.toHaveBeenCalled()
  const dialog = await screen.findByRole('alertdialog')
  await user.click(within(dialog).getByRole('button', { name: 'Void' }))
  expect(await screen.findByText('No records')).toBeTruthy()
  expect(post.mock.calls[0][1]).toMatchObject({ id: 9, void: true })
})

it('shows readable period label in a non-overlapping dropdown and keeps content mounted while switching', async () => {
  let resolveNext!: (value: ReturnType<typeof response>) => void
  const pending = new Promise<ReturnType<typeof response>>((resolve) => {
    resolveNext = resolve
  })
  vi.spyOn(api, 'get')
    .mockResolvedValueOnce(response(true, [item]))
    .mockReturnValueOnce(pending)

  const user = show()
  await screen.findByText('test payment')

  const combobox = screen.getByRole('combobox', { name: 'Accounting period' })
  expect(combobox).toHaveTextContent(/Current period/)
  expect(combobox).not.toHaveTextContent(/^2$/)

  await user.click(combobox)
  const option = await screen.findByRole('option', { name: /Closed period/ })
  expect(option.closest('[data-slot="select-content"]')).toHaveAttribute(
    'data-align-trigger',
    'false'
  )

  await user.click(option)
  expect(combobox).toHaveTextContent(/Closed period/)
  expect(screen.getByText('test payment')).toBeVisible()
  expect(screen.queryByText('Loading...')).toBeNull()

  resolveNext(response(true, []))
  expect(await screen.findByText('No records')).toBeVisible()
})

it('collapses and expands the ledger panel and transaction list smoothly', async () => {
  vi.spyOn(api, 'get').mockResolvedValue(response(true, [item]))
  const user = show()
  await screen.findByText('test payment')

  const ledgerToggle = screen.getByRole('button', { name: 'Collapse' })
  expect(ledgerToggle).toHaveAttribute('aria-expanded', 'true')
  await user.click(ledgerToggle)
  await waitFor(() =>
    expect(screen.queryByText('Estimated net income')).toBeNull()
  )
  const expandLedger = screen.getByRole('button', { name: 'Expand' })
  expect(expandLedger).toHaveAttribute('aria-expanded', 'false')

  await user.click(expandLedger)
  expect(await screen.findByText('Estimated net income')).toBeVisible()
  expect(await screen.findByText('test payment')).toBeVisible()

  const txToggle = screen.getByRole('button', {
    name: 'Collapse Ledger transactions',
  })
  expect(txToggle).toHaveAttribute('aria-expanded', 'true')
  await user.click(txToggle)
  await waitFor(() => expect(screen.queryByText('test payment')).toBeNull())
  expect(screen.getByText('Estimated net income')).toBeVisible()

  await user.click(
    screen.getByRole('button', { name: 'Expand Ledger transactions' })
  )
  expect(await screen.findByText('test payment')).toBeVisible()
})
