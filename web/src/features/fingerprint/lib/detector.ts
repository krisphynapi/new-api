import { decompress } from 'fzstd'

import { decodeDetector } from '../vendor/shared/detector-codec'
import type { SharedDetector } from '../vendor/shared/shared-detector'
import type { Bank, BankModel } from '../vendor/shared/types'

/**
 * 检测器数据来自 lm.ikale.io 的公开静态文件，经本站 /api/fingerprint/data 代理：
 * manifest 指向分块 zstd，bundle 提供模型显示名。整包约 5 MB，浏览器缓存一年。
 *
 * 只加载一次：评分参数（LDA 权重、参考向量、温度 τ）全部在 shared_detector.bin 里，
 * 换库后必须重拉，所以这里不做持久化缓存，刷新页面即取最新。
 */

const DATA_BASE = '/api/fingerprint/data'

type Manifest = Record<string, { parts: string[]; bytes: number }>

type BundleModel = {
  id: string
  display_name?: string
  family?: string
  family_name?: string
  response_count?: number
}

type Bundle = {
  schema: string
  built_at: string
  models: BundleModel[]
}

export type LoadedFingerprintDetector = {
  bank: Bank
  detector: SharedDetector
}

let loading: Promise<LoadedFingerprintDetector> | null = null

async function fetchJSON<T>(path: string): Promise<T> {
  const response = await fetch(`${DATA_BASE}${path}`)
  if (!response.ok) throw new Error(`检测器数据 ${path} 请求失败（HTTP ${response.status}）`)
  return (await response.json()) as T
}

async function fetchChunks(parts: string[]): Promise<Uint8Array> {
  const buffers = await Promise.all(
    parts.map(async (part) => {
      const response = await fetch(`${DATA_BASE}/chunks/${part}`)
      if (!response.ok) throw new Error(`检测器分块 ${part} 请求失败（HTTP ${response.status}）`)
      return new Uint8Array(await response.arrayBuffer())
    }),
  )
  const total = buffers.reduce((sum, buffer) => sum + buffer.length, 0)
  const merged = new Uint8Array(total)
  let offset = 0
  for (const buffer of buffers) {
    merged.set(buffer, offset)
    offset += buffer.length
  }
  return merged
}

function toBank(bundle: Bundle): Bank {
  const models: BankModel[] = bundle.models.map((model) => ({
    id: model.id,
    display_name: model.display_name || model.id,
    family: model.family || '',
    family_name: model.family_name || model.family || '',
    response_count: model.response_count || 0,
  }))
  return {
    schema: bundle.schema,
    built_at: bundle.built_at,
    models,
  }
}

export function loadFingerprintDetector(): Promise<LoadedFingerprintDetector> {
  if (!loading) {
    loading = (async () => {
      const manifest = await fetchJSON<Manifest>('/manifest.json')
      const bundle = await fetchJSON<Bundle>('/bundle.json')
      const entry = manifest['shared_detector.bin']
      if (!entry || !entry.parts?.length) throw new Error('检测器清单缺少 shared_detector.bin')
      const packed = await fetchChunks(entry.parts)
      const detector = decodeDetector(decompress(packed))
      return { bank: toBank(bundle), detector }
    })().catch((error: unknown) => {
      loading = null
      throw error
    })
  }
  return loading
}
