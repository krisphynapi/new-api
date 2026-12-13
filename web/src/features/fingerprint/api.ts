import { api } from '@/lib/api'
import { requireServerSuccess } from '@/lib/server-error-message'

/** 分组 → 该分组当前可用模型（读 abilities 表，不含渠道与密钥）。 */
export type FingerprintCatalogGroup = {
  group: string
  models: string[]
}

export type FingerprintDecision =
  | 'scored'
  | 'partial'
  | 'unscorable'
  | 'not_model'

export type FingerprintCandidate = {
  model: string
  display_name: string
  family: string
  family_name: string
  score: number
  probability: number | null
}

export type FingerprintDiagnostic = {
  index: number
  parsed_numbers: number
  minimum_numbers: number
  accepted: boolean
  raw_out_of_range_count: number
}

export type FingerprintAnalysis = {
  palette?: string[]
  decision: FingerprintDecision
  prediction: string
  prediction_name: string
  family_prediction_name: string
  probability: number | null
  used_outputs: number
  results: FingerprintCandidate[]
  diagnostics: FingerprintDiagnostic[]
  evidence: { label: string; reason: string; method: string }
  sequence: {
    autocorrelation: number
    small_step_share: number
    model_like: boolean
  } | null
}

export type FingerprintUsage = {
  prompt_tokens: number
  completion_tokens: number
  total_tokens: number
}

export type FingerprintSampleState = {
  index: number
  prompt: string
  expected_count: number
  status: 'pending' | 'running' | 'done' | 'failed'
  text?: string
  model?: string
  channel_id?: number
  parsed_numbers: number
  error?: string
  usage?: FingerprintUsage | null
}

export type FingerprintJob = {
  id: number
  group: string
  model: string
  model_display: string
  status: 'queued' | 'running' | 'done' | 'failed'
  stage: 'queued' | 'sampling' | 'scoring' | 'finished'
  progress: number
  record_id: number
  error: string
  created_at: number
  started_at: number
  finished_at: number
}

export type FingerprintJobDetail = {
  job: FingerprintJob
  samples: FingerprintSampleState[]
  analysis: FingerprintAnalysis | null
  usage_total?: FingerprintUsage | null
}

export type FingerprintJobSummary = FingerprintJob & {
  decision: FingerprintDecision | ''
  prediction: string
  prediction_name: string
  probability: number
  used_outputs: number
  palette?: string[]
}

export type FingerprintRecordRow = {
  id: number
  group: string
  model: string
  model_display: string
  decision: FingerprintDecision
  prediction: string
  prediction_name: string
  probability: number
  used_outputs: number
  candidates: string
  created_at: number
}

export type FingerprintChallenge = {
  id: string
  prompt: string
  expected_count: number
}

export async function getFingerprintCatalog(): Promise<FingerprintCatalogGroup[]> {
  const res = await api.get('/api/fingerprint/catalog', { skipErrorHandler: true })
  return (requireServerSuccess(res.data) as { data: { groups: FingerprintCatalogGroup[] } })
    .data.groups
}

/** 建任务：只提交分组、模型与三条挑战，采样和评分都在服务端队列里跑。 */
export async function createFingerprintJob(payload: {
  group: string
  model: string
  model_display?: string
  challenges: FingerprintChallenge[]
}): Promise<FingerprintJob> {
  const res = await api.post('/api/fingerprint/jobs', payload, {
    timeout: 30_000,
    skipErrorHandler: true,
  })
  return (requireServerSuccess(res.data) as { data: { job: FingerprintJob } }).data.job
}

export async function getFingerprintJob(id: number): Promise<FingerprintJobDetail> {
  const res = await api.get(`/api/fingerprint/jobs/${id}`, { skipErrorHandler: true })
  return (requireServerSuccess(res.data) as { data: FingerprintJobDetail }).data
}

export async function listFingerprintJobs(params: {
  limit?: number
  offset?: number
  group?: string
  model?: string
}): Promise<{ jobs: FingerprintJobSummary[]; total: number }> {
  const res = await api.get('/api/fingerprint/jobs', {
    params,
    skipErrorHandler: true,
  })
  return (requireServerSuccess(res.data) as {
    data: { jobs: FingerprintJobSummary[]; total: number }
  }).data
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
/** 删除一条检测记录。仅管理员可用，服务端走 AdminAuth，普通用户会拿到 403。 */
export async function deleteFingerprintJob(id: number): Promise<number> {
  const res = await api.delete(`/api/fingerprint/jobs/${id}`, {
    skipErrorHandler: true,
  })
  return (requireServerSuccess(res.data) as { data: { deleted: number } }).data
    .deleted
}

/** 批量删除检测记录，一次最多 200 条。 */
export async function deleteFingerprintJobs(ids: number[]): Promise<number> {
  const res = await api.post(
    '/api/fingerprint/jobs/delete',
    { ids },
    { skipErrorHandler: true }
  )
  return (requireServerSuccess(res.data) as { data: { deleted: number } }).data
    .deleted
}
