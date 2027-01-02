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

import type { RawModelAnalytics } from '../api'
import { RawModelTable } from '../components/raw-data/RawModelTable'

const models: RawModelAnalytics[] = [
  {
    model: 'gpt-6.3-astra',
    collected_records: 100,
    collected_bytes: 2048,
    current_records: 40,
    current_bytes: 800,
    unexported_records: 10,
    unexported_bytes: 200,
    pending_files: 0,
    pending_bytes: 0,
    pending_records: 0,
    s3_files: 3,
    s3_bytes: 1200,
    s3_records: 60,
    s3_unknown_record_files: 1,
    archive_files: 3,
    archive_bytes: 1200,
    archive_records: 60,
    archive_unknown_record_files: 0,
    share: 0.625,
  },
  {
    model: '',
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
    share: Number.NaN,
  },
]

it('renders per-model rows with inline share bars and no total row', () => {
  render(<RawModelTable models={models} />)

  const table = screen.getByRole('table')
  for (const header of [
    'Model',
    'Historical collected',
    'Current local',
    'Current unpackaged',
    'Uploaded to S3',
    'Disk backup',
    'Share of collected',
  ]) {
    expect(
      within(table).getByRole('columnheader', { name: header })
    ).toBeVisible()
  }

  const rows = within(table).getAllByRole('row')
  expect(rows).toHaveLength(3)
  expect(within(table).queryByText('Total')).not.toBeInTheDocument()

  const first = within(rows[1] as HTMLElement)
  expect(first.getByText('gpt-6.3-astra')).toBeVisible()
  expect(first.getByText('62.5%')).toBeVisible()
  expect(first.getByText(/60\* Records/)).toBeVisible()
  expect(first.getByLabelText('gpt-6.3-astra: 62.5%')).toBeInTheDocument()

  const unknown = within(rows[2] as HTMLElement)
  expect(unknown.getByText('Unknown')).toBeVisible()
  expect(unknown.getByText('0.0%')).toBeVisible()
})

it('renders nothing for an empty model list', () => {
  const { container } = render(<RawModelTable models={[]} />)
  expect(container).toBeEmptyDOMElement()
})
