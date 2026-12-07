/*
Copyright (C) 2023-2026 QuantumNous
*/
import { createFileRoute } from '@tanstack/react-router'

import { MarketPage } from '@/features/market'

export const Route = createFileRoute('/_authenticated/market/')({
  component: MarketPage,
})
