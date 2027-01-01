/*
Copyright (C) 2023-2026 QuantumNous

This program is free software: you can redistribute it and/or modify
it under the terms of the GNU Affero General Public License as published by
the Free Software Foundation, either version 3 of the License, or (at your
option) any later version.

This program is distributed in the hope that it will be useful,
but WITHOUT ANY WARRANTY; without even the implied warranty of
MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE. See the
GNU Affero General Public License for more details.

You should have received a copy of the GNU Affero General Public License
along with this program. If not, see <https://www.gnu.org/licenses/>.

For commercial licensing, contact support@quantumnous.com
*/
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { api } from '@/lib/api'

import { TelegramBindItem } from '../telegram-bind-card'

afterEach(() => vi.restoreAllMocks())

function mockStatus(bound: boolean) {
  return vi.spyOn(api, 'get').mockResolvedValue({
    data: {
      success: true,
      data: { bound, telegram_mask: bound ? '****1234' : '' },
    },
  })
}

describe('TelegramBindItem', () => {
  it('generates a bind code and shows the bot command and deep link', async () => {
    const user = userEvent.setup()
    mockStatus(false)
    const post = vi.spyOn(api, 'post').mockResolvedValue({
      data: {
        success: true,
        data: {
          code: '123456',
          expires_at: Math.floor(Date.now() / 1000) + 600,
          command: '/bind 123456',
          deep_link: 'https://t.me/testbot?start=bind_123456',
          bot_username: 'testbot',
        },
      },
    })
    render(
      <ul>
        <TelegramBindItem />
      </ul>
    )
    expect(await screen.findByText('Not bound')).toBeVisible()
    await user.click(screen.getByRole('button', { name: 'Bind' }))
    const dialog = await screen.findByRole('dialog', { name: 'Bind Telegram' })
    await waitFor(() =>
      expect(post).toHaveBeenCalledWith('/api/user/telegram/bind-code', {})
    )
    expect(screen.getByText('/bind 123456')).toBeVisible()
    expect(screen.getByText('Open Telegram bot').closest('a')).toHaveAttribute(
      'href',
      'https://t.me/testbot?start=bind_123456'
    )
    expect(dialog).toBeVisible()
  })

  it('offers Telegram OAuth binding when enabled', async () => {
    const user = userEvent.setup()
    mockStatus(false)
    vi.spyOn(api, 'post').mockRejectedValue(new Error('not configured'))
    const onBindOAuth = vi.fn()
    render(
      <ul>
        <TelegramBindItem telegramOAuthEnabled onBindOAuth={onBindOAuth} />
      </ul>
    )
    await user.click(await screen.findByRole('button', { name: 'Bind' }))
    expect(onBindOAuth).toHaveBeenCalledTimes(1)
    await user.click(
      screen.getByRole('button', { name: 'Bind via Telegram bot' })
    )
    const oauthButton = await screen.findByRole('button', {
      name: 'Bind with Telegram OAuth',
    })
    await user.click(oauthButton)
    expect(onBindOAuth).toHaveBeenCalledTimes(2)
  })

  it('shows the masked Telegram id when already bound', async () => {
    mockStatus(true)
    render(
      <ul>
        <TelegramBindItem />
      </ul>
    )
    expect(await screen.findByText('****1234')).toBeVisible()
    expect(screen.getByRole('button', { name: 'Bound' })).toBeDisabled()
  })
})
