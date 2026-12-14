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

import { ReceiptLedger } from '../components/receipt-ledger'

vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}))
afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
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
function response(write: boolean, items: unknown[] = [], settled = 0) {
  const totals = {
    epay: 100000,
    private: 1234,
    adjustments: 10,
    upstream: 20000,
    server: 3000,
    settled,
  }
  return {
    data: {
      success: true,
      data: {
        opening: 1700000000,
        can_write: write,
        totals,
        year: totals,
        items,
        more: false,
      },
    },
  }
}
function show() {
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
it('keeps entry unavailable to readers and distinguishes unsettled costs from zero', async () => {
  vi.spyOn(api, 'get').mockResolvedValue(response(false))
  show()
  expect(await screen.findByText('No records')).toBeTruthy()
  expect(screen.queryByRole('button', { name: 'Ledger entry' })).toBeNull()
  expect(screen.getByText('Pending settlement')).toBeTruthy()
  expect(screen.getByText('¥1,012.34')).toBeTruthy()
})
it('saves both monthly costs including zero and filters expenses without changing totals', async () => {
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
  await user.click(await screen.findByRole('button', { name: 'Monthly costs' }))
  await user.type(screen.getByLabelText('Upstream costs'), '12.34')
  await user.type(screen.getByLabelText('Server costs'), '0')
  await user.click(screen.getByRole('button', { name: 'Save' }))
  await waitFor(() =>
    expect(post.mock.calls[0]?.[1]).toMatchObject({
      kind: 'cost',
      amount_fen: 1234,
      server_fen: 0,
    })
  )
})
it('changes months and switches to a read-only archive', async () => {
  const get = vi.spyOn(api, 'get').mockResolvedValue(response(true, [item]))
  const user = show()
  await screen.findByText('test payment')
  const month = screen.getByLabelText('Month') as HTMLInputElement
  const before = month.value
  await user.click(screen.getByLabelText('Previous month'))
  expect(month.value).not.toBe(before)
  await user.click(screen.getByRole('button', { name: 'Archived ledger' }))
  await waitFor(() =>
    expect((get.mock.lastCall?.[1]?.params as { filter: string })?.filter).toBe(
      'archive'
    )
  )
  expect(await screen.findByText('test payment')).toBeTruthy()
  expect(screen.queryByRole('button', { name: 'Edit' })).toBeNull()
  expect(screen.queryByRole('button', { name: 'Ledger entry' })).toBeNull()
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
  await user.click(await screen.findByRole('button', { name: 'Ledger entry' }))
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
  await user.click(await screen.findByRole('button', { name: 'Ledger entry' }))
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
