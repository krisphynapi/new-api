import { useQuery } from '@tanstack/react-query'

import { api } from '@/lib/http-client'
import { requireServerSuccess } from '@/lib/server-error-message'

export type CacheHitRates = {
  groups: Record<string, number | null>
  models: Record<string, number | null>
  group_models: Record<string, Record<string, number | null>>
}

export function useCacheHitRates() {
  return useQuery({
    queryKey: ['cache-hit-rates'],
    queryFn: async () => {
      const response = await api.get<{ success: boolean; data: CacheHitRates }>(
        '/api/perf-metrics/cache-hit-rates'
      )
      return requireServerSuccess(response.data).data
    },
    staleTime: 60_000,
    refetchInterval: 60_000,
    meta: { errorToast: false },
  })
}
