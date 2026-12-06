import { api } from '@/lib/api'

import type {
  ApiResponse,
  RefundEligibleOrder,
  RefundQrcodeUploadResponse,
  RefundRequest,
  RefundSettings,
} from '../types/refund'

export async function getRefundSettings(): Promise<ApiResponse<RefundSettings>> {
  const res = await api.get('/api/user/refund/settings')
  return res.data
}

export async function getRefundEligibleOrders(): Promise<
  ApiResponse<RefundEligibleOrder[]>
> {
  const res = await api.get('/api/user/refund/eligible-orders')
  return res.data
}

export async function getSelfRefundRequests(): Promise<
  ApiResponse<RefundRequest[]>
> {
  const res = await api.get('/api/user/refund/self')
  return res.data
}

export async function uploadRefundQrcode(file: File): Promise<ApiResponse<RefundQrcodeUploadResponse>> {
  const form = new FormData()
  form.append('image', file)
  const res = await api.post('/api/user/refund/qrcode', form)
  return res.data
}

export function refundQrcodeUrl(name: string): string {
  return `/api/user/refund/qrcode/${encodeURIComponent(name)}`
}

export async function applyRefundRequest(payload: {
  topup_id: number
  qrcode_object_name: string
  note?: string
}): Promise<ApiResponse<RefundRequest>> {
  const res = await api.post('/api/user/refund/apply', payload)
  return res.data
}

export async function cancelRefundRequest(id: number): Promise<ApiResponse<{ ok: boolean }>> {
  const res = await api.post(`/api/user/refund/${id}/cancel`)
  return res.data
}

// Admin
export async function adminListRefundRequests(params: {
  p: number
  page_size: number
  status?: string
  keyword?: string
}): Promise<ApiResponse<{ items: RefundRequest[]; total: number }>> {
  const search = new URLSearchParams({
    p: String(params.p),
    page_size: String(params.page_size),
  })
  if (params.status) search.set('status', params.status)
  if (params.keyword) search.set('keyword', params.keyword)
  const res = await api.get(`/api/user/refund/list?${search.toString()}`)
  return res.data
}

export function adminRefundQrcodeUrl(name: string): string {
  return `/api/refund-qrcode/${encodeURIComponent(name)}`
}

export async function adminReviewRefundRequest(
  id: number,
  approve: boolean,
  adminNote: string
): Promise<ApiResponse<{ ok: boolean }>> {
  const res = await api.post(`/api/user/refund/${id}/review`, {
    approve,
    admin_note: adminNote,
  })
  return res.data
}
