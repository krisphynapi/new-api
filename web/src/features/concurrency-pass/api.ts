/*
Copyright (C) 2023-2026 QuantumNous

This program is free software: you can redistribute it and/or modify
it under the terms of the GNU Affero General Public License as
published by the Free Software Foundation, either version 3 of the
License, or (at your option) any later version.

For commercial licensing, please contact support@quantumnous.com
*/
import { api } from '@/lib/api'

import type {
  AdminConcurrencyPassPool,
  ConcurrencyPassOverview,
  ConcurrencyPassPool,
} from './types'

export async function getConcurrencyPassOverview(): Promise<{
  success: boolean
  message?: string
  data?: ConcurrencyPassOverview
}> {
  const res = await api.get('/api/concurrency-pass/overview')
  return res.data
}

export async function getAdminConcurrencyPassPools(): Promise<{
  success: boolean
  message?: string
  data?: { pools: AdminConcurrencyPassPool[] }
}> {
  const res = await api.get('/api/subscription/admin/concurrency-pass/pools')
  return res.data
}

export async function setAdminConcurrencyPassPool(payload: {
  group: string
  pool_size: number
}): Promise<{
  success: boolean
  message?: string
  data?: ConcurrencyPassPool
}> {
  const res = await api.put(
    '/api/subscription/admin/concurrency-pass/pools',
    payload
  )
  return res.data
}
