import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import {
  within,
  cleanup,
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
function show(write: boolean) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  })
  render(
    <QueryClientProvider client={client}>
      <ReceiptLedger
        summary={{ amount_fen: 1234, count: 1, can_write: write }}
        range={{ start: 1, end: 2 }}
      />
    </QueryClientProvider>
  )
  return userEvent.setup()
}
it('keeps receipt entry unavailable to readers and shows an empty period', async () => {
  vi.spyOn(api, 'get').mockResolvedValue({
    data: { success: true, data: { items: [], more: false } },
  })
  const user = show(false)
  expect(screen.queryByRole('button', { name: 'Record receipt' })).toBeNull()
  await user.click(screen.getByRole('button', { name: 'Details' }))
  expect(await screen.findByText('No records')).toBeTruthy()
})
it('rejects excess precision and keeps the amount after a rejected save, then records cents once', async () => {
  const post = vi
    .spyOn(api, 'post')
    .mockResolvedValueOnce({
      data: { success: false, message: 'Failed to save' },
    })
    .mockResolvedValue({ data: { success: true, data: 1 } })
  const user = show(true)
  await user.click(screen.getByRole('button', { name: 'Record receipt' }))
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
    method: 'alipay',
    amount_fen: 1234,
  })
})

it('opens private proof on demand and only voids after confirmation', async () => {
  const item = {
    id: 9,
    method: 'wechat',
    amount_fen: 1234,
    voided_at: 0,
    created_by: 1,
    received_at: 1,
    has_image: true,
    note: 'test payment',
  }
  const get = vi
    .spyOn(api, 'get')
    .mockResolvedValueOnce({
      data: { success: true, data: { items: [item], more: false } },
    })
    .mockResolvedValueOnce({ data: new Blob(['proof'], { type: 'image/png' }) })
    .mockResolvedValue({
      data: {
        success: true,
        data: { items: [{ ...item, voided_at: 2, voided_by: 1 }], more: false },
      },
    })
  const post = vi
    .spyOn(api, 'post')
    .mockResolvedValue({ data: { success: true, data: 9 } })
  const user = show(true)
  vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:proof')
  vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {})
  await user.click(screen.getByRole('button', { name: 'Details' }))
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
  expect(await screen.findByText(/Voided/)).toBeTruthy()
})
