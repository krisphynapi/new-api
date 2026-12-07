// 市场计价单位：草（站点货币）。对用户只显示换算后的金额，不出现原始额度整数，
// 避免「50 万额度 = 1 草」这种难以理解的换算。1 草 = 站点配置的 quotaPerUnit。
import { getCurrencyDisplay } from '@/lib/currency'

export function cloverPerUnit(): number {
  const { config } = getCurrencyDisplay()
  return config.quotaPerUnit > 0 ? config.quotaPerUnit : 500000
}

/** 额度 → 草的数值（不含单位） */
export function grassAmount(quota: number | null | undefined): number {
  const n = Number(quota ?? 0)
  if (!Number.isFinite(n)) return 0
  return n / cloverPerUnit()
}

/** 草 → 额度（提交给后端时用） */
export function quotaFromGrass(amount: number | null | undefined): number {
  const n = Number(amount ?? 0)
  if (!Number.isFinite(n) || n <= 0) return 0
  return Math.round(n * cloverPerUnit())
}

function trimZeros(fixed: string): string {
  const [i, f] = fixed.split('.')
  const frac = (f ?? '').replace(/0+$/, '')
  const intPart = Number(i || '0').toLocaleString('en-US')
  return frac ? `${intPart}.${frac}` : intPart
}

/** 展示用：换算后的草金额，如 0.70 草 / 0.0001 草 / 1,200 草 */
export function grass(quota: number | null | undefined): string {
  const amount = grassAmount(quota)
  const abs = Math.abs(amount)
  const digits = abs >= 1 ? 2 : 4
  return `${trimZeros(amount.toFixed(digits))} 草`
}
