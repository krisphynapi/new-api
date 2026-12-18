import { createFileRoute } from '@tanstack/react-router'

import { UpstreamAccounts } from '@/features/upstream'
import { upstreamAccountsSearchSchema } from '@/features/upstream/search'

export const Route = createFileRoute('/_authenticated/upstream-accounts/')({
  validateSearch: upstreamAccountsSearchSchema,
  component: UpstreamAccounts,
})