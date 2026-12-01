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
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { getCoreRowModel, useReactTable } from '@tanstack/react-table'
import { render, screen, waitFor } from '@testing-library/react'
import { expect, it } from 'vitest'

import { usageLogSchema, type UsageLog } from '../../data/schema'
import { useCommonLogsColumns } from '../columns/common-logs-columns'
import { UsageLogsMobileList } from '../usage-logs-mobile-card'
import { UsageLogsProvider } from '../usage-logs-provider'

const baseLog = usageLogSchema.parse({
  id: 1,
  user_id: 7,
  created_at: 1788840000,
  type: 2,
  content: '',
  model_name: 'gpt-4o-mini',
  username: 'pass-holder',
  channel: 12,
  channel_name: 'main',
  token_name: 'default',
  group: 'default',
  quota: 100,
  prompt_tokens: 10,
  completion_tokens: 20,
})

function Fixture(props: { logs: UsageLog[] }) {
  const columns = useCommonLogsColumns(false, false)
  const table = useReactTable({
    data: props.logs,
    columns,
    getCoreRowModel: getCoreRowModel(),
  })
  return (
    <QueryClientProvider client={new QueryClient()}>
      <UsageLogsProvider>
        <UsageLogsMobileList table={table} logCategory='common' />
      </UsageLogsProvider>
    </QueryClientProvider>
  )
}

it('shows the priority pass badge on logs recorded during an active pass', async () => {
  const log = usageLogSchema.parse({ ...baseLog, is_priority_pass: true })
  render(<Fixture logs={[log]} />)

  await waitFor(() => {
    expect(screen.getByText('Priority pass')).toBeInTheDocument()
  })
})

it('omits the priority pass badge for logs without a pass', async () => {
  render(<Fixture logs={[baseLog]} />)

  await waitFor(() => {
    expect(screen.getByText('gpt-4o-mini')).toBeInTheDocument()
  })
  expect(screen.queryByText('Priority pass')).not.toBeInTheDocument()
})
