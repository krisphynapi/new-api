import { api } from '@/lib/api'
import { requireServerSuccess } from '@/lib/server-error-message'

import type { FingerprintUsage } from './api'

export type ProbeTestType = 'connectivity' | 'tool_call' | 'context' | 'iq'

export type ComprehensiveTestType = ProbeTestType | 'fingerprint'

export type ProbeTestCost = {
  test_type: ComprehensiveTestType
  kind: 'negligible' | 'estimated' | 'tokens'
  text: string
  cost_clover?: number
  input_tokens?: number
  output_tokens?: number
  cache_hit_ratio?: number
}

export type ProbeCodeCheck = {
  label: string
  found: boolean
  length: number
}

export type ProbeTestResult = {
  passed: boolean
  summary: string
  detail?: string
  reply_preview?: string
  code?: string
  code_checks?: ProbeCodeCheck[]
  generation_status?: string
  checksum_status?: string
  svg?: string
  tool_name?: string
  tool_args?: string
  usage?: FingerprintUsage | null
  duration_ms?: number
  accepted?: boolean
}

export type ProbeJob = {
  id: number
  group: string
  model: string
  model_display: string
  test_type: ProbeTestType
  test_label: string
  status: 'queued' | 'running' | 'done' | 'failed'
  cost_display: string
  result: ProbeTestResult | null
  error: string
  like_count: number
  dislike_count?: number
  render_url?: string
  email?: string
  created_at: number
  started_at: number
  finished_at: number
}

export async function getProbePricing(
  group: string,
  model: string
): Promise<Record<ComprehensiveTestType, ProbeTestCost>> {
  const res = await api.get('/api/fingerprint/probe/pricing', {
    params: { group, model },
    skipErrorHandler: true,
  })
  return (
    requireServerSuccess(res.data) as {
      data: { tests: Record<ComprehensiveTestType, ProbeTestCost> }
    }
  ).data.tests
}

export async function createProbeJob(payload: {
  group: string
  model: string
  model_display?: string
  test_type: ProbeTestType
  email?: string
}): Promise<ProbeJob> {
  const res = await api.post('/api/fingerprint/probe/jobs', payload, {
    timeout: 30_000,
    skipErrorHandler: true,
  })
  return (requireServerSuccess(res.data) as { data: { job: ProbeJob } }).data.job
}

export async function listProbeJobs(params: {
  scope: 'personal' | 'all'
  test_type?: string
  group?: string
  model?: string
  limit?: number
  offset?: number
}): Promise<{ jobs: ProbeJob[]; total: number }> {
  const res = await api.get('/api/fingerprint/probe/jobs', {
    params,
    skipErrorHandler: true,
  })
  return (
    requireServerSuccess(res.data) as {
      data: { jobs: ProbeJob[]; total: number }
    }
  ).data
}

export async function voteProbeJob(
  id: number,
  value: 1 | -1
): Promise<{ like_count: number; dislike_count?: number }> {
  const res = await api.post(
    `/api/fingerprint/probe/jobs/${id}/vote`,
    { value },
    { skipErrorHandler: true }
  )
  return (
    requireServerSuccess(res.data) as {
      data: { like_count: number; dislike_count?: number }
    }
  ).data
}

export async function deleteProbeJob(id: number): Promise<number> {
  const res = await api.delete(`/api/fingerprint/probe/jobs/${id}`, {
    skipErrorHandler: true,
  })
  return (requireServerSuccess(res.data) as { data: { deleted: number } }).data
    .deleted
}