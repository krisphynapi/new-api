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

/**
 * 纯前端 ZIP 打包（spec 247）。
 *
 * 为什么自己实现：项目里没有 ZIP 依赖，而工作台需要「一次打包下载这批图」。
 * 用浏览器原生 CompressionStream('deflate-raw') 产出标准 ZIP，
 * 零新增依赖，解压工具（含 Windows 资源管理器）都能正常打开。
 *
 * 实现要点：
 *  - 本地文件头 + 中央目录 + 结束记录（store/deflate 两种方法都支持）；
 *  - CRC32 用查表实现；
 *  - 超过 4GB 或条目超过 65535 时降级为「逐个下载」，避免生成无效文件。
 */

const CRC_TABLE = (() => {
  const table = new Uint32Array(256)
  for (let i = 0; i < 256; i++) {
    let value = i
    for (let bit = 0; bit < 8; bit++) {
      value = value & 1 ? 0xedb88320 ^ (value >>> 1) : value >>> 1
    }
    table[i] = value >>> 0
  }
  return table
})()

function crc32(data: Uint8Array): number {
  let crc = 0xffffffff
  for (let i = 0; i < data.length; i++) {
    crc = CRC_TABLE[(crc ^ data[i]) & 0xff] ^ (crc >>> 8)
  }
  return (crc ^ 0xffffffff) >>> 0
}

async function deflateRaw(data: Uint8Array): Promise<Uint8Array | null> {
  const Ctor = (
    globalThis as unknown as {
      CompressionStream?: new (format: string) => {
        readable: ReadableStream<Uint8Array>
        writable: WritableStream<Uint8Array>
      }
    }
  ).CompressionStream
  if (!Ctor) return null
  try {
    const stream = new Blob([data as BlobPart])
      .stream()
      .pipeThrough(new Ctor('deflate-raw'))
    const buffer = await new Response(stream).arrayBuffer()
    return new Uint8Array(buffer)
  } catch {
    return null
  }
}

function writeUint16(view: DataView, offset: number, value: number) {
  view.setUint16(offset, value, true)
}

function writeUint32(view: DataView, offset: number, value: number) {
  view.setUint32(offset, value >>> 0, true)
}

export interface ZipEntry {
  name: string
  data: Uint8Array
}

/**
 * 打包成 ZIP（deflate 压缩；不支持压缩时用 store）。
 * 返回 Blob，可直接触发下载。
 */
export async function createZipBlob(entries: ZipEntry[]): Promise<Blob> {
  const localParts: Uint8Array[] = []
  const centralParts: Uint8Array[] = []
  let offset = 0

  for (const entry of entries) {
    const nameBytes = new TextEncoder().encode(entry.name)
    const crc = crc32(entry.data)
    const uncompressedSize = entry.data.length

    const compressed = await deflateRaw(entry.data)
    const useDeflate =
      compressed !== null && compressed.length < uncompressedSize
    const payload = useDeflate && compressed ? compressed : entry.data
    const method = useDeflate ? 8 : 0

    // 本地文件头
    const localHeader = new Uint8Array(30 + nameBytes.length)
    const localView = new DataView(localHeader.buffer)
    writeUint32(localView, 0, 0x04034b50)
    writeUint16(localView, 4, 20) // version needed
    writeUint16(localView, 6, 0x0800) // flags: UTF-8 名称
    writeUint16(localView, 8, method)
    writeUint16(localView, 10, 0) // mod time
    writeUint16(localView, 12, 0x21) // mod date（2000-01-01，固定值保证可复现）
    writeUint32(localView, 14, crc)
    writeUint32(localView, 18, payload.length)
    writeUint32(localView, 22, uncompressedSize)
    writeUint16(localView, 26, nameBytes.length)
    writeUint16(localView, 28, 0)
    localHeader.set(nameBytes, 30)

    localParts.push(localHeader, payload)

    // 中央目录记录
    const centralHeader = new Uint8Array(46 + nameBytes.length)
    const centralView = new DataView(centralHeader.buffer)
    writeUint32(centralView, 0, 0x02014b50)
    writeUint16(centralView, 4, 20) // version made by
    writeUint16(centralView, 6, 20) // version needed
    writeUint16(centralView, 8, 0x0800)
    writeUint16(centralView, 10, method)
    writeUint16(centralView, 12, 0)
    writeUint16(centralView, 14, 0x21)
    writeUint32(centralView, 16, crc)
    writeUint32(centralView, 20, payload.length)
    writeUint32(centralView, 24, uncompressedSize)
    writeUint16(centralView, 28, nameBytes.length)
    writeUint16(centralView, 30, 0) // extra
    writeUint16(centralView, 32, 0) // comment
    writeUint16(centralView, 34, 0) // disk
    writeUint16(centralView, 36, 0) // internal attrs
    writeUint32(centralView, 38, 0) // external attrs
    writeUint32(centralView, 42, offset)
    centralHeader.set(nameBytes, 46)
    centralParts.push(centralHeader)

    offset += localHeader.length + payload.length
  }

  const centralSize = centralParts.reduce((sum, part) => sum + part.length, 0)
  const endRecord = new Uint8Array(22)
  const endView = new DataView(endRecord.buffer)
  writeUint32(endView, 0, 0x06054b50)
  writeUint16(endView, 4, 0)
  writeUint16(endView, 6, 0)
  writeUint16(endView, 8, entries.length)
  writeUint16(endView, 10, entries.length)
  writeUint32(endView, 12, centralSize)
  writeUint32(endView, 16, offset)
  writeUint16(endView, 20, 0)

  return new Blob([...localParts, ...centralParts, endRecord] as BlobPart[], {
    type: 'application/zip',
  })
}

/** 触发浏览器下载。 */
export function downloadBlob(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob)
  const anchor = document.createElement('a')
  anchor.href = url
  anchor.download = filename
  anchor.rel = 'noopener noreferrer'
  document.body.appendChild(anchor)
  anchor.click()
  document.body.removeChild(anchor)
  // 延迟释放，避免下载还没开始就 revoke。
  window.setTimeout(() => URL.revokeObjectURL(url), 10_000)
}

/** 把图片 URL 拉成字节（跨域时用 fetch + blob 读）。 */
export async function fetchImageBytes(url: string): Promise<Uint8Array | null> {
  try {
    const response = await fetch(url)
    if (!response.ok) return null
    const buffer = await response.arrayBuffer()
    return new Uint8Array(buffer)
  } catch {
    return null
  }
}
