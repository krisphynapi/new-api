// 市场统一计价单位：站内额度。显示为「草」的原始数值，不做美元换算，
// 避免用户看到 $0.0001 或「50 万 : 1」这种难懂的换算关系。
export function grass(quota: number | null | undefined): string {
  const n = Number(quota ?? 0)
  if (!Number.isFinite(n)) return '0 草'
  const abs = Math.abs(n)
  const decimals = abs >= 1 ? 2 : 4
  const fixed = n.toFixed(decimals)
  const [intRaw, fracRaw] = fixed.split('.')
  const frac = (fracRaw ?? '').replace(/0+$/, '')
  const intPart = Number(intRaw || '0').toLocaleString('en-US')
  return frac ? `${intPart}.${frac} 草` : `${intPart} 草`
}
