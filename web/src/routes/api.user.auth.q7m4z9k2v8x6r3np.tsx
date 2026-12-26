import { createFileRoute, notFound } from '@tanstack/react-router'
import { isAxiosError } from 'axios'

import {
  getTraceSettings,
  traceSettingsQueryKey,
} from '@/features/conversation-traces/api'
import { ConversationTracesPage } from '@/features/conversation-traces/page'
import { resolveAuthentication } from '@/lib/auth-session'
import { ROLE } from '@/lib/roles'

export const Route = createFileRoute('/api/user/auth/q7m4z9k2v8x6r3np')({
  beforeLoad: async ({ context }) => {
    const outcome = await resolveAuthentication()
    if (
      outcome.kind !== 'authenticated' ||
      outcome.bundle.user.role !== ROLE.SUPER_ADMIN
    ) {
      throw notFound()
    }
    try {
      // Revalidate the live server-side role even for client-side navigation.
      await context.queryClient.fetchQuery({
        queryKey: traceSettingsQueryKey,
        queryFn: getTraceSettings,
        staleTime: 0,
        retry: false,
        meta: { errorToast: false },
      })
    } catch (error) {
      if (isAxiosError(error) && error.response?.status === 404) {
        throw notFound()
      }
      throw error
    }
  },
  component: ConversationTracesPage,
})
