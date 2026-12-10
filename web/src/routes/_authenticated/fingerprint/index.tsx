import { createFileRoute } from '@tanstack/react-router'

import { Fingerprint } from '@/features/fingerprint'

export const Route = createFileRoute('/_authenticated/fingerprint/')({
  component: Fingerprint,
})
