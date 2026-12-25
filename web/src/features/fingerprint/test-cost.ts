import type { ComprehensiveTestType, ProbeTestCost } from './probe-api'

type Translate = (key: string, options?: Record<string, unknown>) => string

export function formatTestCost(
  t: Translate,
  testType: ComprehensiveTestType,
  cost: ProbeTestCost | undefined
): string {
  if (!cost) return t('Loading cost estimate...')
  if (testType === 'fingerprint') {
    return t(
      'This test sends 3 real upstream requests (about 300 numbers each plus a prompt); the cost is billed by actual usage on the selected group and channel.'
    )
  }
  if (cost.kind === 'negligible') {
    return t('This test costs very little and is negligible.')
  }
  if (cost.kind === 'tokens') {
    return t('This test is expected to use 5,000–20,000 tokens.')
  }
  if (typeof cost.cost_clover === 'number') {
    const inputTokens = (cost.input_tokens ?? 0).toLocaleString('en-US')
    const outputTokens = (cost.output_tokens ?? 0).toLocaleString('en-US')
    const cachePercent = Math.round((cost.cache_hit_ratio ?? 0.95) * 100)
    return t(
      'Estimated cost: about {{cost}} 🍀 (input {{input}} tokens, output {{output}} tokens; input:output = 40:1, meaning every 40 input tokens correspond to 1 output token; input is priced with {{cache}}% cache hits).',
      {
        cost: cost.cost_clover.toFixed(4),
        input: inputTokens,
        output: outputTokens,
        cache: cachePercent,
      }
    )
  }
  return cost.text
}

/** 确认弹窗中的一行短费用说明；完整口径仍在 formatTestCost。 */
export function formatTestCostBrief(
  t: Translate,
  testType: ComprehensiveTestType,
  cost: ProbeTestCost | undefined
): string {
  if (!cost) return t('Loading cost estimate...')
  if (testType === 'fingerprint') return t('Billed by actual usage')
  if (cost.kind === 'negligible') return t('Negligible cost')
  if (cost.kind === 'tokens') return t('About 5,000–20,000 tokens')
  if (typeof cost.cost_clover === 'number') {
    return t('Estimated {{cost}} 🍀', {
      cost: cost.cost_clover.toFixed(4),
    })
  }
  return cost.text
}
