import { api } from '@/lib/api'
import { requireServerSuccess } from '@/lib/server-error-message'

import type { FingerprintJob, FingerprintJobSummary } from './api'

export type ShowcaseScope = 'personal' | 'all'

export type FingerprintShowcaseJob = FingerprintJobSummary & {
  source: 'fingerprint'
  test_type: 'fingerprint'
  test_label: string
  like_count: number
  dislike_count?: number
}

export type ShowcaseJob = FingerprintShowcaseJob

export const SHOWCASE_QUERY_KEY = ['fingerprint', 'showcase'] as const
export const PERSONAL_STATUS_QUERY_KEY = [
  ...SHOWCASE_QUERY_KEY,
  'personal-status',
] as const
export const PERSONAL_STATUS_LIMIT = 8

export type ShowcaseListData = { jobs: ShowcaseJob[]; total: number }

export function isActiveShowcaseJob(job: ShowcaseJob): boolean {
  return job.status === 'queued' || job.status === 'running'
}

export function asFingerprintShowcaseJob(
  job: FingerprintJob
): FingerprintShowcaseJob {
  return {
    ...job,
    source: 'fingerprint',
    test_type: 'fingerprint',
    test_label: 'Fingerprint test',
    like_count: 0,
    decision: '',
    prediction: '',
    prediction_name: '',
    probability: 0,
    used_outputs: 0,
  }
}

export function prependStatusJob(
  previous: ShowcaseListData | undefined,
  job: ShowcaseJob
): ShowcaseListData {
  const existing = previous?.jobs ?? []
  const withoutDuplicate = existing.filter(
    (item) => !(item.source === job.source && item.id === job.id)
  )
  return {
    jobs: [job, ...withoutDuplicate].slice(0, PERSONAL_STATUS_LIMIT),
    total: previous ? previous.total + 1 : 1,
  }
}

export async function listShowcaseJobs(params: {
  scope: ShowcaseScope
  test_type?: string
  group?: string
  model?: string
  limit?: number
  offset?: number
}): Promise<{ jobs: ShowcaseJob[]; total: number }> {
  const res = await api.get('/api/fingerprint/showcase', {
    params,
    skipErrorHandler: true,
  })
  return (
    requireServerSuccess(res.data) as {
      data: { jobs: ShowcaseJob[]; total: number }
    }
  ).data
}

export async function voteShowcaseJob(
  job: ShowcaseJob,
  value: 1 | -1
): Promise<{ like_count: number; dislike_count?: number }> {
  const res = await api.post(
    `/api/fingerprint/jobs/${job.id}/vote`,
    { value },
    { skipErrorHandler: true }
  )
  return (
    requireServerSuccess(res.data) as {
      data: { like_count: number; dislike_count?: number }
    }
  ).data
}

export async function deleteShowcaseJob(job: {
  source: ShowcaseJob['source']
  id: number
}): Promise<number> {
  const res = await api.delete(`/api/fingerprint/jobs/${job.id}`, {
    skipErrorHandler: true,
  })
  return (requireServerSuccess(res.data) as { data: { deleted: number } }).data
    .deleted
}
