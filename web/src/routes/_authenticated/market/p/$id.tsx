/*
Copyright (C) 2023-2026 QuantumNous
*/
import { createFileRoute, useNavigate } from '@tanstack/react-router'

import { ProductDetailPage } from '@/features/market/components/product-detail'

function MarketProductRoute() {
  const { id } = Route.useParams()
  const navigate = useNavigate()
  const productId = Number(id)
  if (!Number.isFinite(productId) || productId <= 0) {
    return null
  }
  return (
    <ProductDetailPage
      productId={productId}
      onBack={() => void navigate({ to: '/market' })}
    />
  )
}

export const Route = createFileRoute('/_authenticated/market/p/$id')({
  component: MarketProductRoute,
})
