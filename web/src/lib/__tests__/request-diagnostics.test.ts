/*
Copyright (C) 2023-2026 QuantumNous

This program is free software: you can redistribute it and/or modify
it under the terms of the GNU Affero General Public License as published by
the Free Software Foundation, either version 3 of the License, or
(at your option) any later version.

This program is distributed in the hope that it will be useful,
but WITHOUT ANY WARRANTY; without even the implied warranty of
MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE. See the
GNU Affero General Public License for more details.

You should have received a copy of the GNU Affero General Public License
along with this program. If not, see <https://www.gnu.org/licenses/>.

For commercial licensing, please contact support@quantumnous.com
*/
import { AxiosError, type AxiosAdapter } from 'axios'
import { afterEach, expect, it } from 'vitest'

import { api } from '@/lib/http-client'
import { CLIENT_REQUEST_ID_HEADER } from '@/lib/request-diagnostics'

const originalAdapter = api.defaults.adapter

afterEach(() => {
  api.defaults.adapter = originalAdapter
})

it('adds a distinct trace ID to each API request', async () => {
  const requestIDs: string[] = []
  const adapter: AxiosAdapter = async (config) => {
    requestIDs.push(String(config.headers.get(CLIENT_REQUEST_ID_HEADER)))
    return {
      data: { success: true },
      status: 200,
      statusText: 'OK',
      headers: {},
      config,
    }
  }
  api.defaults.adapter = adapter

  await api.post('/diagnostic-one', {})
  await api.post('/diagnostic-two', {})

  expect(requestIDs).toHaveLength(2)
  expect(requestIDs[0]).toMatch(/^[a-f0-9]{32}$/)
  expect(requestIDs[1]).toMatch(/^[a-f0-9]{32}$/)
  expect(new Set(requestIDs).size).toBe(2)
  expect(
    await api
      .get('/diagnostic-status')
      .then(({ config }) => config.headers.get(CLIENT_REQUEST_ID_HEADER))
  ).toMatch(/^[a-f0-9]{32}$/)
})

it('shows the trace ID when an API request fails before receiving a response', async () => {
  const adapter: AxiosAdapter = async (config) => {
    throw new AxiosError('Network Error', 'ERR_NETWORK', config)
  }
  api.defaults.adapter = adapter

  await expect(api.get('/network-failure')).rejects.toThrow(
    /Request ID: [a-f0-9]{32}/
  )
})
