/*
Copyright (C) 2023-2026 QuantumNous
GNU Affero General Public License v3.0+
*/
import { render, screen, waitFor } from '@testing-library/react'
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
  const captureLink = screen.getByText('Capture login token')
  await waitFor(() =>
    expect(captureLink.getAttribute('href') || '').toMatch(/^javascript:/)
  )
})

test('captured session prefills the token form and sends refresh credentials', async () => {
  mocks.createUpstreamAccount.mockReset()
  mocks.createUpstreamAccount.mockResolvedValue({ success: true })
  mocks.getUpstreamLoginConfig.mockResolvedValue({
    success: true,
    data: { upstream_type: 'sub2api', turnstile_enabled: false },
  })
  const onSaved = vi.fn()
  const user = userEvent.setup()
  render(
    <UpstreamAccountDialog
      open
      onOpenChange={vi.fn()}
      capture={{
        baseUrl: 'https://sub.example.com',
        accessToken: 'access-123',
        refreshToken: 'refresh-456',
        sessionExpiresAt: 1893456000,
        username: 'admin@example.com',
        upstreamType: 'sub2api',
      }}
      onSaved={onSaved}
    />
  )

  expect(screen.getByLabelText('Access token')).toHaveValue('access-123')
  expect(
    screen.getByText('Login session captured from upstream')
  ).toBeInTheDocument()

  await user.click(screen.getByRole('button', { name: 'Add account' }))
  await waitFor(() => expect(mocks.createUpstreamAccount).toHaveBeenCalled())
  expect(mocks.createUpstreamAccount).toHaveBeenCalledWith(
    expect.objectContaining({
      base_url: 'https://sub.example.com',
      upstream_type: 'sub2api',
      auth_type: 'token',
      access_token: 'access-123',
      refresh_token: 'refresh-456',
      session_expires_at: 1893456000,
    })
  )
  await waitFor(() => expect(onSaved).toHaveBeenCalled())
})

test('login session cookie mode pastes a browser Cookie header', async () => {
  mocks.createUpstreamAccount.mockReset()
  mocks.createUpstreamAccount.mockResolvedValue({ success: true })
  mocks.getUpstreamLoginConfig.mockResolvedValue({
    success: true,
    data: { upstream_type: 'newapi', turnstile_enabled: true },
  })
  const onSaved = vi.fn()
  const user = userEvent.setup()
  render(
    <UpstreamAccountDialog open onOpenChange={vi.fn()} onSaved={onSaved} />
  )

  await user.type(screen.getByLabelText('Site URL'), 'https://kele520.com')
  await user.click(screen.getByRole('button', { name: 'Login session' }))
  await user.type(
    screen.getByLabelText('Session Cookie'),
    'Cookie: session=abc123; theme=dark'
  )
  await user.click(screen.getByRole('button', { name: 'Add account' }))

  await waitFor(() => expect(mocks.createUpstreamAccount).toHaveBeenCalled())
  expect(mocks.createUpstreamAccount).toHaveBeenCalledWith(
    expect.objectContaining({
      base_url: 'https://kele520.com',
      auth_type: 'cookie',
      session_cookie: 'Cookie: session=abc123; theme=dark',
    })
  )
  expect(mocks.createUpstreamAccount.mock.calls[0][0]).not.toHaveProperty(
    'access_token'
  )
  await waitFor(() => expect(onSaved).toHaveBeenCalled())
})
