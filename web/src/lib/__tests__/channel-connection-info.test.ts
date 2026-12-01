/*
Copyright (C) 2023-2026 QuantumNous

This program is free software: you can redistribute it and/or modify
it under the terms of the GNU Affero General Public License as
published by the Free Software Foundation, either version 3 of the
 License, or (at your option) any later version.

This program is distributed in the hope that it will be useful,
but WITHOUT ANY WARRANTY; without even the implied warranty of
MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE. See the
GNU Affero General Public License for more details.

You should have received a copy of the GNU Affero General Public License
along with this program. If not, see <https://www.gnu.org/licenses/>.

For commercial licensing, please contact support@quantumnous.com
*/
import { describe, expect, it } from 'vitest'

import { parseChannelConnectionInfo } from '@/lib/channel-connection-info'

describe('channel connection info parsing', () => {
  it('recognises the payload copied from the API token page', () => {
    // 站点令牌页「复制连接信息」产出的就是这个形状
    const payload = JSON.stringify({
      _type: 'newapi_channel_conn',
      key: 'sk-example',
      url: 'https://api.krisphyn.cc',
    })
    const parsed = parseChannelConnectionInfo(payload)
    expect(parsed).toEqual({
      key: 'sk-example',
      url: 'https://api.krisphyn.cc',
    })
  })

  it('tolerates surrounding whitespace and pretty printed json', () => {
    const payload = JSON.stringify(
      {
        _type: 'newapi_channel_conn',
        key: 'sk-example',
        url: 'https://api.krisphyn.cc',
      },
      null,
      2
    )
    expect(parseChannelConnectionInfo(`  ${payload}  `)?.url).toBe(
      'https://api.krisphyn.cc'
    )
  })

  it('rejects payloads without the expected type marker', () => {
    expect(
      parseChannelConnectionInfo(
        JSON.stringify({ key: 'sk-example', url: 'https://api.krisphyn.cc' })
      )
    ).toBeNull()
  })

  it('rejects payloads missing the key or the url', () => {
    expect(
      parseChannelConnectionInfo(
        JSON.stringify({ _type: 'newapi_channel_conn', key: 'sk-example' })
      )
    ).toBeNull()
    expect(
      parseChannelConnectionInfo(
        JSON.stringify({
          _type: 'newapi_channel_conn',
          url: 'https://api.krisphyn.cc',
        })
      )
    ).toBeNull()
  })
})
