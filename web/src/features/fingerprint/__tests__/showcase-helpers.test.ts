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
import type { ProbeJob, ProbeTestCost } from '../probe-api'
import {
  asFingerprintShowcaseJob,
  asProbeShowcaseJob,
  PERSONAL_STATUS_LIMIT,
  prependStatusJob,
  type ShowcaseJob,
} from '../showcase-api'
import { formatTestCost } from '../test-cost'

const t = (key: string, options?: Record<string, unknown>) => {
  if (!options) return key
  return Object.entries(options).reduce(
    (text, [name, value]) => text.replace(`{{${name}}}`, String(value)),
    key
  )
}

function probeJob(overrides: Partial<ProbeJob> = {}): ProbeJob {
  return {
    id: 1,
    group: 'vip',
    model: 'gpt-test',
    model_display: 'GPT Test',
    test_type: 'connectivity',
    test_label: '连通性测试',
    status: 'queued',
    cost_display: '极低',
    result: null,
    error: '',
    like_count: 0,
    created_at: 100,
    started_at: 0,
    finished_at: 0,
    ...overrides,
  }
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

describe('showcase helpers', () => {
  test('new submissions are prepended, deduplicated and capped', () => {
    const initialJobs: ShowcaseJob[] = Array.from(
      { length: PERSONAL_STATUS_LIMIT },
      (_, index) => asProbeShowcaseJob(probeJob({ id: index + 1 }))
    )
    const fingerprint = asFingerprintShowcaseJob(fingerprintJob({ id: 1 }))

    const withFingerprint = prependStatusJob(
      { jobs: initialJobs, total: PERSONAL_STATUS_LIMIT },
      fingerprint
    )
    expect(withFingerprint.jobs).toHaveLength(PERSONAL_STATUS_LIMIT)
    expect(withFingerprint.jobs[0]).toEqual(fingerprint)
    expect(withFingerprint.total).toBe(PERSONAL_STATUS_LIMIT + 1)
    // 指纹与 probe 的 ID 命名空间独立，同 ID 不应互相覆盖。
    expect(
      withFingerprint.jobs.some((job) => job.source === 'probe' && job.id === 1)
    ).toBe(true)

    const replacement = asFingerprintShowcaseJob(
      fingerprintJob({ id: 1, status: 'running', progress: 40 })
    )
    const replaced = prependStatusJob(withFingerprint, replacement)
    expect(
      replaced.jobs.filter((job) => job.source === 'fingerprint')
    ).toHaveLength(1)
    expect(replaced.jobs[0]).toMatchObject({
      source: 'fingerprint',
      id: 1,
      status: 'running',
      progress: 40,
    })
    expect(replaced.total).toBe(PERSONAL_STATUS_LIMIT + 2)
  })

  test('created responses become valid showcase jobs', () => {
    const probe = asProbeShowcaseJob(probeJob({ id: 7, status: 'queued' }))
    expect(probe.source).toBe('probe')
    expect(probe.test_type).toBe('connectivity')

    const fingerprint = asFingerprintShowcaseJob(
      fingerprintJob({ id: 7, status: 'queued' })
    )
    expect(fingerprint).toMatchObject({
      source: 'fingerprint',
      test_type: 'fingerprint',
      test_label: 'Fingerprint detection',
      like_count: 0,
      decision: '',
      used_outputs: 0,
    })
  })

  test('test type titles are localized through meta and tolerate unknown types', () => {
    expect(testTypeTitle(t, 'fingerprint')).toBe('Fingerprint detection')
    expect(testTypeTitle(t, 'connectivity')).toBe('Connectivity test')
    expect(testTypeTitle(t, 'unknown')).toBe('unknown')
  })
})

describe('formatTestCost', () => {
  const contextCost: ProbeTestCost = {
    test_type: 'context',
    kind: 'estimated',
    text: 'backend text',
    cost_clover: 1.23456,
    input_tokens: 250000,
    output_tokens: 6250,
    cache_hit_ratio: 0.95,
  }

  test('context estimate explains the 40:1 input/output ratio and 95% cache', () => {
    const text = formatTestCost(t, 'context', contextCost)
    expect(text).toContain('1.2346')
    expect(text).toContain('250,000')
    expect(text).toContain('6,250')
    expect(text).toContain('40:1')
    expect(text).toContain('95%')
  })

  test('negligible, token-based and fingerprint estimates are localized', () => {
    expect(
      formatTestCost(t, 'connectivity', {
        test_type: 'connectivity',
        kind: 'negligible',
        text: 'backend text',
      })
    ).toBe('This test costs very little and is negligible.')
    expect(
      formatTestCost(t, 'iq', {
        test_type: 'iq',
        kind: 'tokens',
        text: 'backend text',
      })
    ).toBe('This test is expected to use 5,000–20,000 tokens.')
    expect(
      formatTestCost(t, 'fingerprint', {
        test_type: 'fingerprint',
        kind: 'estimated',
        text: 'backend text',
      })
    ).toContain('3 real upstream requests')
  })
})
