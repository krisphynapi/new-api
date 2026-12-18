import { createFileRoute } from '@tanstack/react-router'

import { UpstreamAccounts } from '@/features/upstream'

export const Route = createFileRoute('/_authenticated/upstream-accounts/')({
  component: UpstreamAccounts,
})
