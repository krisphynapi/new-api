import { api } from '@/lib/api'
import { requireServerSuccess } from '@/lib/server-error-message'

/** 分组 → 该分组当前可用模型（来自 abilities 表，只读）。 */
export type FingerprintCatalogGroup = {
  group: string
  models: string[]
}

export type FingerprintCatalog = {
  groups: FingerprintCatalogGroup[]
}

export type FingerprintSample = {
  text: string
  model: string
  channel_id: number
}

export type FingerprintRecordRow = {
  id: number
  group: string
  model: string
  model_display: string
  decision: 'scored' | 'partial' | 'unscorable' | 'not_model'
  prediction: string
  prediction_name: string
  probability: number
  used_outputs: number
  candidates: string
  created_at: number
}

export type FingerprintCandidate = {
  model: string
  display_name: string
  family: string
  family_name: string
  score: number
  probability: number | null
}

export async function getFingerprintCatalog(): Promise<FingerprintCatalog> {
  const res = await api.get('/api/fingerprint/catalog', {
    skipErrorHandler: true,
  })
  return (requireServerSuccess(res.data) as { data: FingerprintCatalog }).data
}

export async function sampleFingerprint(payload: {
  group: string
  model: string
  prompt: string
  expected_count: number
}): Promise<FingerprintSample> {
  const res = await api.post('/api/fingerprint/sample', payload, {
    timeout: 120000,
    skipErrorHandler: true,
  })
  return (requireServerSuccess(res.data) as { data: FingerprintSample }).data
}

export async function saveFingerprintRecord(payload: {
  group: string
  model: string
  model_display: string
  decision: string
  prediction: string
  prediction_name: string
  probability: number
  used_outputs: number
  candidates: FingerprintCandidate[]
}): Promise<{ id: number }> {
  const res = await api.post('/api/fingerprint/records', payload, {
    skipErrorHandler: true,
  })
  return (requireServerSuccess(res.data) as { data: { id: number } }).data
}

export async function listFingerprintRecords(params: {
  limit?: number
  offset?: number
  group?: string
  model?: string
}): Promise<{ records: FingerprintRecordRow[]; total: number }> {
  const res = await api.get('/api/fingerprint/records', {
    params,
    skipErrorHandler: true,
  })
  return (requireServerSuccess(res.data) as {
    data: { records: FingerprintRecordRow[]; total: number }
  }).data
}
