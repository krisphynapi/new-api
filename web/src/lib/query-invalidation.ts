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

For commercial licensing, please contact support@quantumnous.com
*/
import type { QueryClient } from '@tanstack/react-query'

/**
 * Invalidate every view that reflects model/group names and pricing. Call this
 * after a successful group or model rename/change so the model status page,
 * model square and cache-hit rates refresh in the current tab.
 */
export function invalidateModelStatusViews(queryClient: QueryClient): void {
  void queryClient.invalidateQueries({ queryKey: ['model-monitor'] })
  void queryClient.invalidateQueries({ queryKey: ['pricing'] })
  void queryClient.invalidateQueries({ queryKey: ['cache-hit-rates'] })
}
