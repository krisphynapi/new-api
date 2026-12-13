import { z } from 'zod'

import { api } from '@/lib/api'
import { requireServerSuccess } from '@/lib/server-error-message'

// CNY cash is independent of the configurable wallet symbol and exchange rate.
export const formatCny = new Intl.NumberFormat('zh-CN', {
  style: 'currency',
  currency: 'CNY',
}).format

export const receiptPath = '/api/subscription/admin/receipts'
export const receiptSchema = z.object({
  amount: z
    .string()
    .regex(/^\d{1,8}(?:\.\d{1,2})?$/)
    .refine((v) => Number(v) > 0),
  method: z.enum(['wechat', 'alipay', 'other']),
  received: z
    .string()
    .refine((v) => Date.parse(v) > 0 && Date.parse(v) <= Date.now()),
  note: z.string().max(300),
})
export type ReceiptForm = z.infer<typeof receiptSchema>
export type Receipt = {
  id: number
  amount_fen: number
  method: ReceiptForm['method']
  received_at: number
  note: string
  created_by: number
  voided_by: number
  voided_at: number
  has_image: boolean
}
export async function listReceipts(params: {
  start?: number
  end?: number
  p: number
}) {
  const res = await api.get<{
    success: boolean
    data: { items: Receipt[]; more: boolean }
  }>(receiptPath, { params })
  return requireServerSuccess(res.data).data
}

export async function saveReceipt(
  values: ReceiptForm,
  submission: string,
  file?: File
) {
  let image: string | undefined
  if (file) {
    image = await new Promise<string>((resolve, reject) => {
      const reader = new FileReader()
      reader.addEventListener('load', () =>
        resolve(String(reader.result).split(',')[1])
      )
      reader.addEventListener('error', () => reject(reader.error))
      reader.readAsDataURL(file)
    })
  }
  const [yuan, fen = ''] = values.amount.split('.')
  const res = await api.post(receiptPath, {
    submission,
    method: values.method,
    amount_fen: Number(yuan) * 100 + Number(fen.padEnd(2, '0')),
    received_at: Math.floor(Date.parse(values.received) / 1000),
    note: values.note,
    image,
  })
  requireServerSuccess(res.data)
}
