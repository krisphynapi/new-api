// 市场计价单位：四叶草 🍀（站内额度）。
// 后端仍以 NewAPI 底层 quota 存储，500,000 quota = 1 🍀。
// 所有对用户展示与输入都使用 🍀，页面不再出现原始 quota 数字。
import { getCurrencyDisplay } from '@/lib/currency'

export const CLOVER_UNIT = 500000
export const CLOVER_SYMBOL = '🍀'

export function cloverPerUnit(): number {
  const { config } = getCurrencyDisplay()
  return config.quotaPerUnit > 0 ? config.quotaPerUnit : CLOVER_UNIT
}

/** 底层 quota → 四叶草数值（不含单位） */
export function cloverAmount(quota: number | null | undefined): number {
  const n = Number(quota ?? 0)
  if (!Number.isFinite(n)) return 0
  return n / cloverPerUnit()
}

/** 四叶草 → 底层 quota（提交给后端时用） */
export function quotaFromClover(amount: number | null | undefined): number {
  const n = Number(amount ?? 0)
  if (!Number.isFinite(n) || n <= 0) return 0
  return Math.max(1, Math.round(n * cloverPerUnit()))
}

function trimZeros(fixed: string): string {
  const [i, f] = fixed.split('.')
  const frac = (f ?? '').replace(/0+$/, '')
  const intPart = Number(i || '0').toLocaleString('en-US')
  return frac ? `${intPart}.${frac}` : intPart
}

/** 输入框用：把 quota 转成尽量短的 🍀 数值字符串 */
export function cloverInput(quota: number | null | undefined): string {
  const amount = cloverAmount(quota)
  if (amount === 0) return '0'
  return trimZeros(amount.toFixed(6))
}

/** 展示用：如 0.70 🍀 / 0.0001 🍀 / 1,200 🍀 */
export function clover(quota: number | null | undefined): string {
  const amount = cloverAmount(quota)
  const abs = Math.abs(amount)
  const digits = abs >= 1 ? 2 : 4
  return `${trimZeros(amount.toFixed(digits))} ${CLOVER_SYMBOL}`
}

// 兼容旧调用名：市场内的“草”统一升级为四叶草。
export const grassAmount = cloverAmount
export const quotaFromGrass = quotaFromClover
export const grass = clover

/** 兼容历史文案：把「数字 + 草」统一显示成四叶草，避免旧商品副标题继续出现草。 */
export function marketText(text: string | null | undefined): string {
  if (!text) return ''
  return text.replace(/(\d+(?:\.\d+)?)\s*草/g, '$1 🍀')
}
