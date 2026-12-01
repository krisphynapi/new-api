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
import { expect, it } from 'vitest'

import { createZipBlob } from '../lib/zip'

async function blobBytes(blob: Blob) {
  return new Uint8Array(await blob.arrayBuffer())
}

it('produces a zip archive with the local header and central directory', async () => {
  const entries = [
    { name: 'a.txt', data: new TextEncoder().encode('hello world') },
    { name: 'b.txt', data: new TextEncoder().encode('second file') },
  ]
  const blob = await createZipBlob(entries)
  const bytes = await blobBytes(blob)

  // 第一个字节是本地文件头签名 PK\x03\x04
  expect(bytes.slice(0, 4)).toEqual(new Uint8Array([0x50, 0x4b, 0x03, 0x04]))
  // 结尾是中央目录结束记录 PK\x05\x06
  expect(bytes.slice(-22, -18)).toEqual(
    new Uint8Array([0x50, 0x4b, 0x05, 0x06])
  )

  // 两个条目 → 中央目录里应有两条记录（PK\x01\x02）
  let centralCount = 0
  for (let i = 0; i < bytes.length - 4; i++) {
    if (
      bytes[i] === 0x50 &&
      bytes[i + 1] === 0x4b &&
      bytes[i + 2] === 0x01 &&
      bytes[i + 3] === 0x02
    ) {
      centralCount++
    }
  }
  expect(centralCount).toBe(2)

  // 文件名以 UTF-8 出现在包里
  const text = new TextDecoder('latin1').decode(bytes)
  expect(text).toContain('a.txt')
  expect(text).toContain('b.txt')
})

it('handles an empty entry list without throwing', async () => {
  const blob = await createZipBlob([])
  const bytes = await blobBytes(blob)
  expect(bytes.length).toBe(22)
  expect(bytes.slice(0, 4)).toEqual(new Uint8Array([0x50, 0x4b, 0x05, 0x06]))
})
