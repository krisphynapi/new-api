import { z } from 'zod'

import { api } from '@/lib/api'
import { requireServerSuccess } from '@/lib/server-error-message'

// CNY cash is independent of the configurable wallet symbol and exchange rate.
export const formatCny = new Intl.NumberFormat('zh-CN', {
  style: 'currency',
  currency: 'CNY',
}).format

export const ledgerPath = '/api/subscription/admin/ledger'
export const archivePath = '/api/subscription/admin/receipts'
export const shanghai = (seconds = Date.now() / 1000) =>
  new Date((seconds + 8 * 3600) * 1000).toISOString().slice(0, 19)
export const monthOf = (seconds?: number) => shanghai(seconds).slice(0, 7)
export const localTime = (stamp: string) =>
  Math.floor(Date.parse(`${stamp}+08:00`) / 1000)
export const money = (fen: number) => formatCny(fen / 100)

const amount = z.string().regex(/^\d{1,8}(?:\.\d{1,2})?$/)
export const receiptSchema = z
  .object({
    amount,
    server: z.string(),
    method: z.enum([
      'wechat',
      'alipay',
      'other',
      'refund',
      'fee',
      'upstream',
      'server',
      'promotion',
      'other_expense',
      'cost',
    ]),
    received: z
      .string()
      .refine((v) => localTime(v) > 0 && localTime(v) <= Date.now() / 1000),
    note: z.string().max(300),
  })
  .superRefine((data, ctx) => {
    if (data.method === 'cost') {
      if (!amount.safeParse(data.server).success) {
        ctx.addIssue({
          code: 'custom',
          path: ['server'],
          message: 'Invalid amount',
        })
      }
    } else if (Number(data.amount) <= 0) {
      ctx.addIssue({
        code: 'custom',
        path: ['amount'],
        message: 'Invalid amount',
      })
    }
  })
export type ReceiptForm = z.infer<typeof receiptSchema>
export type Entry = {
  id: number
  kind: ReceiptForm['method'] | 'epay' | 'other'
  occurred_at: number
  amount_fen: number
  server_fen: number
  note: string
  actor: number
  voided: boolean
  has_image: boolean
  created_at: number
  revision: number
}
export type Totals = {
  epay: number
  private: number
  adjustments: number
  upstream: number
  server: number
  promotion: number
  other: number
  settled: number
}
export type Period = {
  id: number
  started_at: number
  closed_at: number
  close_note: string
  closed_by: number
  epay_fen: number
  private_fen: number
  upstream_fen: number
  server_fen: number
  promotion_fen: number
  other_expense_fen: number
  adjustment_fen: number
}
export type Ledger = {
  month: string
  opening: number
  period_id: number
  current_period_id: number
  period_start: number
  period_end: number
  closed: boolean
  close_note: string
  periods: Period[]
  can_write: boolean
  totals: Totals
  year: Totals
  costs: Entry | null
  items: Entry[]
  more: boolean
}
export type Filter = 'all' | 'income' | 'expense' | 'void' | 'archive'
export async function getLedger(params: {
  period_id: number
  filter: Filter
  p: number
  month?: string
}) {
  const res = await api.get<{ success: boolean; data: Ledger }>(ledgerPath, {
    params,
  })
  return requireServerSuccess(res.data).data
}
export async function closeLedgerPeriod(note: string, submission: string) {
  const res = await api.post(`${ledgerPath}/close`, { note, submission })
  requireServerSuccess(res.data)
}
function cents(value: string) {
  const [yuan, fen = ''] = value.split('.')
  return Number(yuan) * 100 + Number(fen.padEnd(2, '0'))
}
export async function saveReceipt(
  values: ReceiptForm,
  submission: string,
  id?: number,
  file?: File,
  removeImage?: boolean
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

  const res = await api.post(ledgerPath, {
    submission,
    id,
    kind: values.method,
    amount_fen: cents(values.amount),
    server_fen: values.method === 'cost' ? cents(values.server) : undefined,
    occurred_at: localTime(values.received),
    note: values.note,
    image,
    remove_image: removeImage,
  })
  requireServerSuccess(res.data)
}
