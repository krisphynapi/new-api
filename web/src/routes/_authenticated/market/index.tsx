/*
Copyright (C) 2023-2026 QuantumNous
*/
import { createFileRoute } from '@tanstack/react-router'
import z from 'zod'

import { MarketPage } from '@/features/market'

// stock: 缺省 / 'in' = 仅看有货（默认）；'all' = 含缺货。非法值回落到默认。
const marketSearchSchema = z.object({
  stock: z.enum(['in', 'all']).optional().catch(undefined),
})

export const Route = createFileRoute('/_authenticated/market/')({
  validateSearch: marketSearchSchema,
  component: MarketPage,
})