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
import { render, screen, within } from '@testing-library/react'
import { expect, it } from 'vitest'

import type {
  ConversationTraceSettings,
  RawAnalyticsMetrics,
  RawAnalyticsResponse,
  RawStorageStatus,
} from '../api'
import { RawLifecycleOverview } from '../components/raw-data/RawLifecycleOverview'

function metrics(
  overrides: Partial<RawAnalyticsMetrics> = {}
): RawAnalyticsMetrics {
  return {
    collected_records: 0,
    collected_bytes: 0,
    current_records: 0,
    current_bytes: 0,
    unexported_records: 0,
    unexported_bytes: 0,
    pending_files: 0,
    pending_bytes: 0,
    pending_records: 0,
    s3_files: 0,
    s3_bytes: 0,
    s3_records: 0,
    s3_unknown_record_files: 0,
    archive_files: 0,
    archive_bytes: 0,
    archive_records: 0,
    archive_unknown_record_files: 0,
    share: 0,
    ...overrides,
  }
}

const GiB = 1024 ** 3

function analytics(
  overrides: Partial<RawAnalyticsResponse> = {}
): RawAnalyticsResponse {
  return {
    models: [],
    totals: metrics({
      collected_records: 1000,
      collected_bytes: 500 * GiB,
      current_records: 100,
      current_bytes: 20 * GiB,
      unexported_records: 10,
      unexported_bytes: 2 * GiB,
      s3_files: 5,
      s3_bytes: 300 * GiB,
      s3_records: 400,
      archive_files: 3,
      archive_bytes: 200 * GiB,
      archive_records: 600,
      share: 1,
    }),
    timeline: [],
    sources: {
      s3_configured: true,
      s3_reachable: true,
      archive_configured: true,
      archive_reachable: true,
    },
    archive_disk_total_bytes: 1000 * GiB,
    archive_disk_used_bytes: 350 * GiB,
    archive_disk_free_bytes: 650 * GiB,
    generated_at: '2026-12-30T01:00:00Z',
    ...overrides,
  }
}

const settings: ConversationTraceSettings = {
  enabled: true,
  mode: 'rawdata',
  all_groups: true,
  groups: [],
  models: [],
  allowed_users: [],
  excluded_users: [],
  retention_days: 17,
  max_size_mb: 1024,
}

const storage: RawStorageStatus = {
  path: '/data/rawdata',
  disk_total_bytes: 100 * GiB,
  disk_used_bytes: 37 * GiB,
  disk_free_bytes: 63 * GiB,
  trajectory_total_bytes: 12 * GiB,
  raw_records_bytes: 4 * GiB,
  jsonl_files_bytes: 6 * GiB,
  archive_staging_bytes: 2 * GiB,
  raw_record_count: 128,
  jsonl_file_count: 12,
  updated_at: '2026-12-30T01:00:00Z',
}

function card(title: string): HTMLElement {
  const node = screen.getByText(title).closest('[data-slot="card"]')
  if (!node) throw new Error(`Card ${title} not found`)
  return node as HTMLElement
}

it('shows five lifecycle cards with distinct ownership and backup capacity share', () => {
  render(
    <RawLifecycleOverview
      analytics={analytics()}
      settings={settings}
      storage={storage}
    />
  )

  for (const title of [
    'Capture status',
    'Historical collected',
    'Unpackaged data',
    'Uploaded to S3',
    'Disk backup',
  ]) {
    expect(screen.getByText(title)).toBeVisible()
  }

  // Historical collected and S3 uploaded are separate cards.
  const history = card('Historical collected')
  expect(history).toHaveTextContent('536.9 GB')
  expect(history).not.toHaveTextContent('322.1 GB')
  const s3 = card('Uploaded to S3')
  expect(s3).toHaveTextContent('322.1 GB')
  expect(s3).not.toHaveTextContent('536.9 GB')

  // Backup capacity ratio uses archive bytes / archive disk total.
  const backup = card('Disk backup')
  expect(within(backup).getByText('20.0%')).toBeVisible()
  expect(within(backup).getByText(/Disk capacity:/)).toBeVisible()
  expect(
    within(backup).getByLabelText('Backup share of disk capacity: 20.0%')
  ).toBeInTheDocument()

  // Local disk appears once, inside the local card.
  expect(screen.getAllByText(/Local disk:/)).toHaveLength(1)
  expect(card('Unpackaged data')).toHaveTextContent(/Local disk:/)
})

it('handles missing disk capacity without crashing', () => {
  render(
    <RawLifecycleOverview
      analytics={analytics({
        archive_disk_total_bytes: 0,
        archive_disk_used_bytes: 0,
        archive_disk_free_bytes: 0,
      })}
      settings={settings}
      storage={storage}
    />
  )
  const backup = card('Disk backup')
  expect(
    within(backup).getByText('Backup share of disk capacity')
  ).toBeVisible()
  expect(
    within(backup).queryByLabelText(/Backup share of disk capacity:/)
  ).not.toBeInTheDocument()
})
