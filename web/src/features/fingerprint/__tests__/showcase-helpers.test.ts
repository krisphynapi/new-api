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
import { describe, expect, test } from 'vitest'

import type { FingerprintJob } from '../api'
import { testTypeTitle } from '../components/test-meta'
import {
  asFingerprintShowcaseJob,
  PERSONAL_STATUS_LIMIT,
  prependStatusJob,
  type ShowcaseJob,
} from '../showcase-api'

const t = (key: string, options?: Record<string, unknown>) => {
  if (!options) return key
  return Object.entries(options).reduce(
    (text, [name, value]) => text.replace(`{{${name}}}`, String(value)),
    key
  )
}

function fingerprintJob(
  overrides: Partial<FingerprintJob> = {}
): FingerprintJob {
  return {
    id: 1,
    group: 'vip',
    model: 'gpt-test',
    model_display: 'GPT Test',
    status: 'queued',
    stage: 'queued',
    progress: 0,
    record_id: 0,
    error: '',
    created_at: 100,
    started_at: 0,
    finished_at: 0,
    ...overrides,
  }
}

describe('fingerprint showcase helpers', () => {
  test('new submissions are prepended and deduplicated', () => {
    const initialJobs: ShowcaseJob[] = Array.from(
      { length: PERSONAL_STATUS_LIMIT },
      (_, index) => asFingerprintShowcaseJob(fingerprintJob({ id: index + 1 }))
    )
    const latest = asFingerprintShowcaseJob(fingerprintJob({ id: 99 }))

    const withLatest = prependStatusJob(
      { jobs: initialJobs, total: PERSONAL_STATUS_LIMIT },
      latest
    )
    expect(withLatest.jobs).toHaveLength(PERSONAL_STATUS_LIMIT)
    expect(withLatest.jobs[0]).toEqual(latest)
    expect(withLatest.total).toBe(PERSONAL_STATUS_LIMIT + 1)

    const replacement = asFingerprintShowcaseJob(
      fingerprintJob({ id: 99, status: 'running', progress: 40 })
    )
    const replaced = prependStatusJob(withLatest, replacement)
    expect(replaced.jobs.filter((job) => job.id === 99)).toHaveLength(1)
    expect(replaced.jobs[0]).toMatchObject({
      source: 'fingerprint',
      id: 99,
      status: 'running',
      progress: 40,
    })
    expect(replaced.total).toBe(PERSONAL_STATUS_LIMIT + 2)
  })

  test('created responses become valid fingerprint showcase jobs', () => {
    const fingerprint = asFingerprintShowcaseJob(
      fingerprintJob({ id: 7, status: 'queued' })
    )
    expect(fingerprint).toMatchObject({
      source: 'fingerprint',
      test_type: 'fingerprint',
      test_label: 'Fingerprint test',
      like_count: 0,
      decision: '',
      used_outputs: 0,
    })
  })

  test('fingerprint test title is localized and unknown types are tolerated', () => {
    expect(testTypeTitle(t, 'fingerprint')).toBe('Fingerprint test')
    expect(testTypeTitle(t, 'unknown')).toBe('unknown')
  })
})
