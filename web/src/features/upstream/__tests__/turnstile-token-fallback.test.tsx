/*
Copyright (C) 2023-2026 QuantumNous
GNU Affero General Public License v3.0+
*/
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { expect, test, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  getUpstreamLoginConfig: vi.fn(),
  createUpstreamAccount: vi.fn(),
  updateUpstreamAccount: vi.fn(),
}))

vi.mock('../api', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../api')>()
  return {
    ...actual,
    getUpstreamLoginConfig: mocks.getUpstreamLoginConfig,
    createUpstreamAccount: mocks.createUpstreamAccount,
    updateUpstreamAccount: mocks.updateUpstreamAccount,
  }
})

import { UpstreamAccountDialog } from '../account-dialog'

test('Turnstile-protected upstream guides the admin to the access token flow', async () => {
  mocks.getUpstreamLoginConfig.mockResolvedValue({
    success: true,
    data: {
      upstream_type: 'newapi',
      turnstile_enabled: true,
      turnstile_site_key: '0x4AAAAAAEI6C2qxq4VtXdEC',
    },
  })
  const user = userEvent.setup()
  render(
    <UpstreamAccountDialog open onOpenChange={vi.fn()} onSaved={vi.fn()} />
  )

  await user.type(screen.getByLabelText('Site URL'), 'https://kele520.com')

  expect(
    await screen.findByText(
      'Cloudflare verification required',
      {},
      {
        timeout: 3000,
      }
    )
  ).toBeInTheDocument()
  expect(
    screen.getByRole('button', { name: 'Open upstream site' })
  ).toBeInTheDocument()

  await user.click(screen.getByRole('button', { name: 'Use an access token' }))
  expect(screen.getByLabelText('Access token')).toBeInTheDocument()
})
