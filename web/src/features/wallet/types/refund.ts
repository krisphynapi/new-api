export interface ApiResponse<T = unknown> {
  success: boolean
  message?: string
  data?: T
}

export interface RefundSettings {
  enabled: boolean
  ratio_basis_points: number
  deadline_days: number
  notice: string
}

export interface RefundEligibleOrder {
  id: number
  user_id: number
  amount: number
  money: number
  trade_no: string
  payment_method: string
  payment_provider: string
  create_time: number
  complete_time: number
  refund_amount_minor: number
  original_amount_minor: number
  currency: string
}

export type RefundRequestStatus =
  | 'pending'
  | 'approved'
  | 'rejected'
  | 'cancelled'

export interface RefundRequest {
  id: number
  user_id: number
  topup_id: number
  trade_no: string
  payment_provider: string
  payment_method: string
  original_amount_minor: number
  refund_amount_minor: number
  currency: string
  ratio_basis_points: number
  deadline_days: number
  note: string
  qrcode_url?: string
  status: RefundRequestStatus
  admin_note: string
  reviewed_by: number
  reviewed_at: number
  created_at: number
  updated_at: number
}

export interface RefundQrcodeUploadResponse {
  object_name: string
}
