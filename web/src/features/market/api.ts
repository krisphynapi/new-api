import { useQuery, useQueryClient } from '@tanstack/react-query'
/*
Copyright (C) 2023-2026 QuantumNous

This program is free software: you can redistribute it and/or modify
it under the terms of the GNU Affero General Public License as
published by the Free Software Foundation, either version 3 of the
License, or (at your option) any later version.

This program is distributed in the hope that it will be useful, but
WITHOUT ANY WARRANTY; without even the implied warranty of
MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE. See the
GNU Affero General Public License for more details.

You should have received a copy of the GNU Affero General Public License
along with this program. If not, see <https://www.gnu.org/licenses/>.

For commercial licensing, please contact support@quantumnous.com
*/
import type { AxiosResponse } from 'axios'

import { api } from '@/lib/api'

type Envelope<T> = { success: boolean; message?: string; data?: T }

function unwrap<T>(res: AxiosResponse<Envelope<T>>): T {
  if (!res.data?.success) {
    throw new Error(res.data?.message || 'request failed')
  }
  return res.data.data as T
}

export interface MarketProduct {
  id: number
  name: string
  subtitle: string
  description: string
  cover_url: string
  gallery: string
  specs: string
  faq: string
  purchase_notes: string
  category: string
  price_quota: number
  deliver_type: 'text' | 'quota_redemption' | 'file' | 'bundle'
  stock_mode: 'pool' | 'copyable'
  quota_per_code: number
  purchase_limit: number
  visible_groups: string
  success_tips: string
  remain_stock: number
  file_name: string
  file_size: number
  delivery_images?: string
  delivery_files?: string
  sort_order: number
  status: number
  remain: number
  sold: number
  sold_out: boolean
  /** 官方商品（root/管理员发布）为 true，用户自售为 false */
  is_official: boolean
  /** 修改申请 JSON；非空代表有改动待审核，商品本体仍是旧版。 */
  pending_patch?: string
  pending_at?: number
  /** 1 = 管理员强制下架，卖家不能自行重新上架 */
  force_off: number
  seller_user_id: number
  audit_status: number
  audit_note?: string
}

export interface MarketAdminProduct extends MarketProduct {
  file_key: string
  delivery_text?: string
}

export interface MarketOrder {
  id: number
  trade_no: string
  user_id: number
  /** 管理端列表会带上买家用户名，买家端为空。 */
  buyer_name?: string
  product_id: number
  product_name: string
  quantity: number
  unit_price: number
  total_price: number
  status: number
  remark: string
  /** 0 = 官方商品；>0 = 卖家。 */
  seller_user_id?: number
  seller_name?: string
  seller_income?: number
  commission?: number
  created_at: number
  refunded_at: number
}

export interface MarketOrderFile {
  name: string
  size: number
  download_url: string
}

export interface MarketOrderItem {
  id: number
  content: string
  images?: string[]
  files?: MarketOrderFile[]
  revoked: boolean
  download_url?: string
}

export interface MarketOrderDetail {
  order: MarketOrder
  items: MarketOrderItem[]
  deliver_type: MarketProduct['deliver_type']
  file_name: string
}

export interface MarketStockRow {
  id: number
  preview: string
  status: number
  order_id: number
  sold_to: number
  sold_at: number
  created_at: number
}

export interface MarketStats {
  today_orders: number
  today_quota: number
  total_orders: number
  total_quota: number
  stock_available: number
  low_stock: Array<{ id: number; name: string; remain: number }>
  pending_audits: number
  commission_total: number
  seller_payout: number
  commission_pct: number
  manual_income_today: number
  manual_expense_today: number
  manual_income_all: number
  manual_expense_all: number
  daily: Array<{ date: string; orders: number; quota: number }>
  top_products: Array<{
    id: number
    name: string
    quantity: number
    amount: number
  }>
}

export interface MarketLedgerEntry {
  id: number
  direction: number // 0=收入 1=支出
  amount: number
  note: string
  created_by: number
  created_by_name?: string
  created_at: number
}

export interface MarketLedgerPage {
  items: MarketLedgerEntry[]
  total: number
  page: number
  page_size: number
  income_all: number
  expense_all: number
  income_today: number
  expense_today: number
}

export interface MarketSellerProduct {
  id: number
  name: string
  subtitle: string
  cover_url: string
  category: string
  price_quota: number
  deliver_type: MarketProduct['deliver_type']
  stock_mode: MarketProduct['stock_mode']
  remain_stock: number
  remain: number
  sold: number
  status: number
  audit_status: number
  audit_note: string
  purchase_limit: number
  delivery_images?: string
  delivery_files?: string
  delivery_text?: string
  file_name?: string
  file_size?: number
  /** 修改申请 JSON；非空表示有改动待审核。 */
  pending_patch?: string
  pending_at?: number
  created_at: number
  updated_at: number
  force_off: number
}

export interface MarketSellerStats {
  selling: number
  pending: number
  rejected: number
  paid_orders: number
  income: number
  commission: number
  commission_pct: number
  deposit_paid: boolean
  deposit_quota: number
}

export interface MarketSellerDeposit {
  amount: number
  paid: boolean
  paid_quota: number
}

export interface MarketAuditItem {
  id: number
  name: string
  subtitle: string
  description: string
  cover_url: string
  gallery: string
  category: string
  price_quota: number
  deliver_type: MarketProduct['deliver_type']
  stock_mode: MarketProduct['stock_mode']
  quota_per_code: number
  remain_stock: number
  remain: number
  status: number
  audit_status: number
  audit_note: string
  seller_user_id: number
  /** 修改申请 JSON：非空代表这条是「已上架商品的改动待审」，商品本体仍是在架旧版。 */
  pending_patch?: string
  pending_at?: number
  created_at: number
  updated_at: number
}

export interface MarketAdminLog {
  id: number
  actor: number
  action: string
  product_id: number
  order_id: number
  detail: string
  created_at: number
}

// ---------------------------------------------------------------------------
// 用户端
// ---------------------------------------------------------------------------

export function useMarketProducts(params: {
  keyword?: string
  category?: string
  stock?: 'in' | 'all'
}) {
  return useQuery({
    queryKey: ['market-products', params],
    queryFn: async () => {
      const res = await api.get<Envelope<{ items: MarketProduct[] }>>(
        '/api/market/products',
        {
          params,
        }
      )
      return unwrap(res).items
    },
    staleTime: 15_000,
  })
}

export function useMarketProduct(id: number, enabled = true) {
  return useQuery({
    queryKey: ['market-product', id],
    queryFn: async () => {
      const res = await api.get<Envelope<MarketProduct>>(
        `/api/market/products/${id}`
      )
      return unwrap(res)
    },
    enabled: enabled && id > 0,
    staleTime: 15_000,
  })
}

export interface PurchaseResult {
  order: MarketOrder
  content: string[]
  items: MarketOrderItem[]
}

export async function purchaseMarketProduct(payload: {
  product_id: number
  quantity: number
  idempotency_key: string
}): Promise<PurchaseResult> {
  const res = await api.post<Envelope<PurchaseResult>>(
    '/api/market/orders',
    payload
  )
  return unwrap(res)
}

export function useMyMarketOrders(page: number, status?: number) {
  return useQuery({
    queryKey: ['market-orders', page, status],
    queryFn: async () => {
      const res = await api.get<
        Envelope<{
          items: MarketOrder[]
          total: number
          page: number
          page_size: number
        }>
      >('/api/market/orders', { params: { page, page_size: 20, status } })
      return unwrap(res)
    },
    staleTime: 10_000,
  })
}

export async function getMyMarketOrder(id: number): Promise<MarketOrderDetail> {
  const res = await api.get<Envelope<MarketOrderDetail>>(
    `/api/market/orders/${id}`
  )
  return unwrap(res)
}

export function useMyMarketOrderDetail(id: number | null) {
  return useQuery({
    queryKey: ['market-order-detail', id],
    queryFn: () => getMyMarketOrder(id ?? 0),
    enabled: (id ?? 0) > 0,
    staleTime: 0,
  })
}

// ---------------------------------------------------------------------------
// 管理端
// ---------------------------------------------------------------------------

export function useMarketAdminProducts(enabled: boolean) {
  return useQuery({
    queryKey: ['market-admin-products'],
    queryFn: async () => {
      const res = await api.get<Envelope<{ items: MarketAdminProduct[] }>>(
        '/api/market/admin/products'
      )
      return unwrap(res).items
    },
    enabled,
    staleTime: 10_000,
  })
}

export function useMarketAdminOrders(params: {
  page: number
  status?: number
  keyword?: string
  enabled: boolean
}) {
  return useQuery({
    queryKey: ['market-admin-orders', params],
    queryFn: async () => {
      const res = await api.get<
        Envelope<{
          items: MarketOrder[]
          total: number
          page: number
          page_size: number
        }>
      >('/api/market/admin/orders', {
        params: {
          page: params.page,
          page_size: 20,
          status: params.status,
          keyword: params.keyword,
        },
      })
      return unwrap(res)
    },
    enabled: params.enabled,
    staleTime: 10_000,
  })
}

export function useMarketStock(productId: number | null) {
  return useQuery({
    queryKey: ['market-stock', productId],
    queryFn: async () => {
      const res = await api.get<Envelope<{ items: MarketStockRow[] }>>(
        `/api/market/admin/products/${productId}/stock`
      )
      return unwrap(res).items
    },
    enabled: (productId ?? 0) > 0,
    staleTime: 5_000,
  })
}

export function useMarketStats(enabled: boolean) {
  return useQuery({
    queryKey: ['market-stats'],
    queryFn: async () => {
      const res = await api.get<Envelope<MarketStats>>(
        '/api/market/admin/stats'
      )
      return unwrap(res)
    },
    enabled,
    staleTime: 15_000,
  })
}

export function useMarketLogs(enabled: boolean) {
  return useQuery({
    queryKey: ['market-logs'],
    queryFn: async () => {
      const res = await api.get<Envelope<{ items: MarketAdminLog[] }>>(
        '/api/market/admin/logs'
      )
      return unwrap(res).items
    },
    enabled,
    staleTime: 15_000,
  })
}

export interface MarketProductPayload {
  name: string
  subtitle: string
  description: string
  cover_url: string
  gallery: string
  specs: string
  faq: string
  purchase_notes: string
  category: string
  price_quota: number
  deliver_type: string
  stock_mode: string
  quota_per_code: number
  content: string
  purchase_limit: number
  visible_groups: string
  success_tips: string
  file_key: string
  file_name: string
  delivery_images?: string
  delivery_files?: string
  remain_stock: number
  test_content?: string
  sort_order: number
  status: number
}

export async function createMarketProduct(payload: MarketProductPayload) {
  const res = await api.post<Envelope<MarketAdminProduct>>(
    '/api/market/admin/products',
    payload
  )
  return unwrap(res)
}

export async function updateMarketProduct(
  id: number,
  payload: MarketProductPayload
) {
  const res = await api.put<Envelope<MarketAdminProduct>>(
    `/api/market/admin/products/${id}`,
    payload
  )
  return unwrap(res)
}

export async function setMarketProductStatus(id: number, status: number) {
  const res = await api.patch<Envelope<{ id: number; status: number }>>(
    `/api/market/admin/products/${id}/status`,
    { status }
  )
  return unwrap(res)
}

export async function deleteMarketProduct(id: number) {
  const res = await api.delete<Envelope<{ id: number }>>(
    `/api/market/admin/products/${id}`
  )
  return unwrap(res)
}

export async function importMarketStock(productId: number, text: string) {
  const res = await api.post<
    Envelope<{ imported: number; duplicated: number; empty: number }>
  >(`/api/market/admin/products/${productId}/stock`, { text })
  return unwrap(res)
}

export async function voidMarketStock(itemId: number) {
  const res = await api.delete<Envelope<{ id: number }>>(
    `/api/market/admin/stock/${itemId}`
  )
  return unwrap(res)
}

export async function setMarketCopyableStock(
  productId: number,
  remainStock: number
) {
  const res = await api.post<Envelope<MarketAdminProduct>>(
    `/api/market/admin/products/${productId}/stock-quantity`,
    { remain_stock: remainStock }
  )
  return unwrap(res)
}

export async function resendMarketOrder(orderId: number, reason: string) {
  const res = await api.post<Envelope<{ items: MarketOrderItem[] }>>(
    `/api/market/admin/orders/${orderId}/resend`,
    { reason }
  )
  return unwrap(res)
}

export async function refundMarketOrder(orderId: number, reason: string) {
  const res = await api.post<Envelope<{ id: number }>>(
    `/api/market/admin/orders/${orderId}/refund`,
    { reason }
  )
  return unwrap(res)
}

export async function revealMarketOrderContent(orderId: number) {
  const res = await api.get<Envelope<{ items: MarketOrderItem[] }>>(
    `/api/market/admin/orders/${orderId}/content`
  )
  return unwrap(res)
}

export async function uploadMarketImage(file: File, sellerMode = false) {
  const form = new FormData()
  form.append('image', file)
  const res = await api.post<Envelope<{ url: string; name: string }>>(
    sellerMode ? '/api/market/seller/image' : '/api/market/admin/image',
    form
  )
  return unwrap(res)
}

export async function uploadMarketFile(file: File, sellerMode = false) {
  const form = new FormData()
  form.append('file', file)
  const res = await api.post<
    Envelope<{ key: string; name: string; size: number; sha256: string }>
  >(sellerMode ? '/api/market/seller/file' : '/api/market/admin/file', form)
  return unwrap(res)
}

// ---------------------------------------------------------------------------
// 自售（卖家）
// ---------------------------------------------------------------------------

export function useMarketSellerProducts(enabled: boolean) {
  return useQuery({
    queryKey: ['market-seller-products'],
    queryFn: async () => {
      const res = await api.get<
        Envelope<{ items: MarketSellerProduct[]; limit: number }>
      >('/api/market/seller/products')
      return unwrap(res)
    },
    enabled,
    staleTime: 10_000,
  })
}

export function useMarketSellerStats(enabled: boolean) {
  return useQuery({
    queryKey: ['market-seller-stats'],
    queryFn: async () => {
      const res = await api.get<Envelope<MarketSellerStats>>(
        '/api/market/seller/stats'
      )
      return unwrap(res)
    },
    enabled,
    staleTime: 15_000,
  })
}

export interface MarketAdminDeposit {
  amount: number
  default_amount: number
}

export async function getAdminProductDetail(id: number) {
  const res = await api.get<Envelope<MarketAdminProduct>>(
    `/api/market/admin/products/${id}`
  )
  return unwrap(res)
}

export function useMarketAdminDeposit(enabled: boolean) {
  return useQuery({
    queryKey: ['market-admin-deposit'],
    queryFn: async () => {
      const res = await api.get<Envelope<MarketAdminDeposit>>(
        '/api/market/admin/deposit'
      )
      return unwrap(res)
    },
    enabled,
    staleTime: 15_000,
  })
}

export async function setMarketDeposit(amount: number) {
  const res = await api.patch<Envelope<{ amount: number }>>(
    '/api/market/admin/deposit',
    {
      amount,
    }
  )
  return unwrap(res)
}

export function useMarketSellerDeposit(enabled: boolean) {
  return useQuery({
    queryKey: ['market-seller-deposit'],
    queryFn: async () => {
      const res = await api.get<Envelope<MarketSellerDeposit>>(
        '/api/market/seller/deposit'
      )
      return unwrap(res)
    },
    enabled,
    staleTime: 15_000,
  })
}

export async function paySellerDeposit() {
  const res = await api.post<Envelope<MarketSellerDeposit>>(
    '/api/market/seller/deposit',
    {}
  )
  return unwrap(res)
}

export async function createSellerProduct(payload: MarketProductPayload) {
  const res = await api.post<Envelope<MarketAdminProduct>>(
    '/api/market/seller/products',
    payload
  )
  return unwrap(res)
}

export async function updateSellerProduct(
  id: number,
  payload: MarketProductPayload
) {
  const res = await api.put<Envelope<MarketAdminProduct>>(
    `/api/market/seller/products/${id}`,
    payload
  )
  return unwrap(res)
}

export async function setSellerProductStatus(id: number, status: number) {
  const res = await api.patch<Envelope<{ id: number; status: number }>>(
    `/api/market/seller/products/${id}/status`,
    { status }
  )
  return unwrap(res)
}

export async function deleteSellerProduct(id: number) {
  const res = await api.delete<Envelope<{ id: number }>>(
    `/api/market/seller/products/${id}`
  )
  return unwrap(res)
}

export async function importSellerStock(id: number, text: string) {
  const res = await api.post<
    Envelope<{ imported: number; duplicated: number; empty: number }>
  >(`/api/market/seller/products/${id}/stock`, { text })
  return unwrap(res)
}

export interface MarketAfterSale {
  id: number
  order_id: number
  user_id: number
  product_id: number
  product_name: string
  seller_user_id: number
  reason: string
  reply: string
  status: number
  replied_by: number
  user_unread: number
  seller_unread: number
  admin_unread: number
  last_message_at: number
  created_at: number
  updated_at: number
  messages?: MarketAfterSaleMessage[]
}

export interface MarketAfterSaleMessage {
  id: number
  after_sale_id: number
  author_id: number
  author_name: string
  author_role: 'buyer' | 'seller' | 'admin' | 'system'
  content: string
  created_at: number
}

export interface MarketRestockRequest {
  id: number
  product_id: number
  product_name: string
  seller_user_id: number
  user_id: number
  note: string
  status: number
  handled_by: number
  handled_at: number
  created_at: number
  updated_at: number
}

export interface MarketInboxSummary {
  total: number
  admin: number
  admin_after_sales: number
  admin_restock: number
  seller: number
  buyer: number
}

export async function createMarketAfterSale(orderId: number, reason: string) {
  const res = await api.post<Envelope<MarketAfterSale>>(
    '/api/market/after-sales',
    {
      order_id: orderId,
      reason,
    }
  )
  return unwrap(res)
}

export async function listMyMarketAfterSales(): Promise<MarketAfterSale[]> {
  const res = await api.get<Envelope<{ items: MarketAfterSale[] }>>(
    '/api/market/after-sales'
  )
  return unwrap(res).items ?? []
}

export async function listSellerMarketAfterSales(): Promise<MarketAfterSale[]> {
  const res = await api.get<Envelope<{ items: MarketAfterSale[] }>>(
    '/api/market/seller/after-sales'
  )
  return unwrap(res).items ?? []
}

export async function getMarketAfterSale(id: number): Promise<MarketAfterSale> {
  const res = await api.get<Envelope<MarketAfterSale>>(
    `/api/market/after-sales/${id}`
  )
  return unwrap(res)
}

export async function postMarketAfterSaleMessage(id: number, content: string) {
  const res = await api.post<Envelope<{ message: MarketAfterSaleMessage }>>(
    `/api/market/after-sales/${id}/messages`,
    { content }
  )
  return unwrap(res)
}

export async function listAdminMarketAfterSales(
  status = -1
): Promise<MarketAfterSale[]> {
  const res = await api.get<Envelope<{ items: MarketAfterSale[] }>>(
    '/api/market/admin/after-sales',
    {
      params: { status },
    }
  )
  return unwrap(res).items ?? []
}

export async function replyMarketAfterSale(id: number, reply: string) {
  const res = await api.post<Envelope<{ id: number }>>(
    `/api/market/admin/after-sales/${id}/reply`,
    {
      reply,
    }
  )
  return unwrap(res)
}

export async function closeMarketAfterSale(id: number) {
  const res = await api.post<Envelope<{ id: number }>>(
    `/api/market/admin/after-sales/${id}/close`
  )
  return unwrap(res)
}

export async function createMarketRestockRequest(
  productId: number,
  note: string
) {
  const res = await api.post<
    Envelope<MarketRestockRequest | { id: number; duplicate: boolean }>
  >(`/api/market/products/${productId}/restock-requests`, { note })
  return unwrap(res)
}

export async function listMyMarketRestockRequests(): Promise<
  MarketRestockRequest[]
> {
  const res = await api.get<Envelope<{ items: MarketRestockRequest[] }>>(
    '/api/market/restock-requests'
  )
  return unwrap(res).items ?? []
}

export async function listAdminMarketRestockRequests(
  status = -1
): Promise<MarketRestockRequest[]> {
  const res = await api.get<Envelope<{ items: MarketRestockRequest[] }>>(
    '/api/market/admin/restock-requests',
    { params: { status } }
  )
  return unwrap(res).items ?? []
}

export async function handleAdminMarketRestockRequest(id: number) {
  const res = await api.post<Envelope<{ id: number }>>(
    `/api/market/admin/restock-requests/${id}/handle`
  )
  return unwrap(res)
}

export async function listSellerMarketRestockRequests(): Promise<
  MarketRestockRequest[]
> {
  const res = await api.get<Envelope<{ items: MarketRestockRequest[] }>>(
    '/api/market/seller/restock-requests'
  )
  return unwrap(res).items ?? []
}

export async function handleSellerMarketRestockRequest(id: number) {
  const res = await api.post<Envelope<{ id: number }>>(
    `/api/market/seller/restock-requests/${id}/handle`
  )
  return unwrap(res)
}

export function useMarketInboxSummary(enabled = true) {
  return useQuery({
    queryKey: ['market-inbox-summary'],
    queryFn: async () => {
      const res = await api.get<Envelope<MarketInboxSummary>>(
        '/api/market/inbox-summary'
      )
      return unwrap(res)
    },
    enabled,
    staleTime: 15_000,
    refetchInterval: 30_000,
  })
}

export async function getAdminPreviewProduct(
  id: number
): Promise<MarketProduct> {
  const res = await api.get<Envelope<MarketProduct>>(
    `/api/market/admin/products/${id}/preview`
  )
  return unwrap(res)
}

export async function getSellerPreviewProduct(
  id: number
): Promise<MarketProduct> {
  const res = await api.get<Envelope<MarketProduct>>(
    `/api/market/seller/products/${id}/preview`
  )
  return unwrap(res)
}

export async function getSellerProductDetail(
  id: number
): Promise<MarketAdminProduct> {
  const res = await api.get<Envelope<MarketAdminProduct>>(
    `/api/market/seller/products/${id}`
  )
  return unwrap(res)
}

export async function getSellerTestContent(id: number) {
  const res = await api.get<Envelope<{ content: string }>>(
    `/api/market/seller/products/${id}/test-content`
  )
  return unwrap(res)
}

// ---------------------------------------------------------------------------
// 审核（管理端）
// ---------------------------------------------------------------------------

export function useMarketAudits(status: number, enabled: boolean) {
  return useQuery({
    queryKey: ['market-audits', status],
    queryFn: async () => {
      const res = await api.get<Envelope<{ items: MarketAuditItem[] }>>(
        '/api/market/admin/audits',
        { params: { status } }
      )
      return unwrap(res).items
    },
    enabled,
    staleTime: 5_000,
  })
}

export async function auditMarketProduct(
  id: number,
  action: 'approve' | 'reject',
  note: string
) {
  const res = await api.post<Envelope<MarketAdminProduct>>(
    `/api/market/admin/products/${id}/audit`,
    { action, note }
  )
  return unwrap(res)
}

export async function getAdminTestContent(id: number) {
  const res = await api.get<Envelope<{ content: string }>>(
    `/api/market/admin/products/${id}/test-content`
  )
  return unwrap(res)
}

export function useMarketLedger(enabled: boolean, page: number) {
  return useQuery({
    queryKey: ['market-ledger', page],
    queryFn: async () => {
      const res = await api.get<Envelope<MarketLedgerPage>>(
        `/api/market/admin/ledger?p=${page}`
      )
      return unwrap(res)
    },
    enabled,
    staleTime: 10_000,
  })
}

export async function createMarketLedgerEntry(
  direction: number,
  amount: number,
  note: string
) {
  const res = await api.post<Envelope<{ id: number }>>(
    '/api/market/admin/ledger',
    {
      direction,
      amount,
      note,
    }
  )
  return unwrap(res)
}

export async function deleteMarketLedgerEntry(id: number) {
  const res = await api.delete<Envelope<{ ok: boolean }>>(
    `/api/market/admin/ledger/${id}`
  )
  return unwrap(res)
}

export function useInvalidateMarket() {
  const client = useQueryClient()
  return () => {
    client.invalidateQueries({ queryKey: ['market-products'] })
    client.invalidateQueries({ queryKey: ['market-admin-products'] })
    client.invalidateQueries({ queryKey: ['market-orders'] })
    client.invalidateQueries({ queryKey: ['market-admin-orders'] })
    client.invalidateQueries({ queryKey: ['market-stats'] })
    client.invalidateQueries({ queryKey: ['market-logs'] })
    client.invalidateQueries({ queryKey: ['market-stock'] })
    client.invalidateQueries({ queryKey: ['market-seller-products'] })
    client.invalidateQueries({ queryKey: ['market-seller-stats'] })
    client.invalidateQueries({ queryKey: ['market-audits'] })
    client.invalidateQueries({ queryKey: ['market-seller-deposit'] })
    client.invalidateQueries({ queryKey: ['market-admin-deposit'] })
    client.invalidateQueries({ queryKey: ['market-inbox-summary'] })
    client.invalidateQueries({ queryKey: ['market-after-sales'] })
    client.invalidateQueries({ queryKey: ['market-seller-after-sales'] })
    client.invalidateQueries({ queryKey: ['market-restock-requests'] })
    client.invalidateQueries({ queryKey: ['market-admin-restock-requests'] })
    client.invalidateQueries({ queryKey: ['market-seller-restock-requests'] })
    client.invalidateQueries({ queryKey: ['market-ledger'] })
  }
}

export { unwrap as unwrapMarketEnvelope }
