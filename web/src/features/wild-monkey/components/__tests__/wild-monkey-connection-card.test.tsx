/*
Copyright (C) 2023-2026 QuantumNous

This program is free software: you can redistribute it and/or modify
it under the terms of the GNU Affero General Public License as
published by the Free Software Foundation, either version 3 of the License, or
(at your option) any later version.

This program is distributed in the hope that it will be useful,
but WITHOUT ANY WARRANTY; without even the implied warranty of
MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE. See the
GNU Affero General Public License for more details.

You should have received a copy of the GNU Affero General Public License
along with this program. If not, see <https://www.gnu.org/licenses/>.

For commercial licensing, please contact support@quantumnous.com
*/
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { WildMonkeyConnectionCard } from '../wild-monkey-connection-card'

const getConnection = vi.fn()

vi.mock('../../api', () => ({
  getWildMonkeyConnection: () => getConnection(),
}))

function renderCard() {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  return render(
    <QueryClientProvider client={queryClient}>
      <WildMonkeyConnectionCard />
    </QueryClientProvider>
  )
}

describe('WildMonkeyConnectionCard', () => {
  beforeEach(() => {
    getConnection.mockReset()
  })

  it('shows the base URL and the full access key so the user can copy them', async () => {
    getConnection.mockResolvedValue({
      base_url: 'https://api.example.com/v1',
      channels: [
        {
          id: 7,
          name: 'my-upstream',
          base_url: 'https://api.example.com/v1',
          access_key: 'wm-abcdefghijklmnopqrstuvwxyz',
          upstream: 'https://up.example.com/v1',
          strip_mode: 'security',
          curl: { openai: 'curl https://api.example.com/v1/chat/completions' },
        },
      ],
    })
    renderCard()

    expect(
      await screen.findByText('https://api.example.com/v1')
    ).toBeInTheDocument()
    expect(
      screen.getByText('wm-abcdefghijklmnopqrstuvwxyz')
    ).toBeInTheDocument()
  })

  it('prompts to add a channel when there is no channel yet', async () => {
    getConnection.mockResolvedValue({ base_url: 'https://x/v1', channels: [] })
    renderCard()

    expect(
      await screen.findByText(
        'Add a channel first — then your base URL and key appear here.'
      )
    ).toBeInTheDocument()
  })

  it('reveals the cURL example on demand', async () => {
    const user = userEvent.setup()
    const curl = 'curl https://api.example.com/v1/chat/completions'
    getConnection.mockResolvedValue({
      base_url: 'https://api.example.com/v1',
      channels: [
        {
          id: 7,
          name: 'my-upstream',
          base_url: 'https://api.example.com/v1',
          access_key: 'wm-key',
          upstream: 'https://up.example.com/v1',
          strip_mode: 'security',
          curl: { openai: curl },
        },
      ],
    })
    renderCard()

    const toggle = await screen.findByText('Show cURL example')
    const details = toggle.closest('details')
    expect(details).not.toBeNull()
    expect(details?.open).toBe(false)
    await user.click(toggle)
    expect(details?.open).toBe(true)
    expect(screen.getByText(curl)).toBeInTheDocument()
  })
})
