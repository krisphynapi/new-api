import type { Analysis, Bank, Output } from '../vendor/shared/types'
import { analyzeSharedOutputs } from '../vendor/shared/shared-detector'
import type { SharedDetector } from '../vendor/shared/shared-detector'

/**
 * 一次检测的评分入口。allowPartial = 1～2 条有效回答时也给排名（无置信度），
 * 与官方网页默认行为一致；严格三条才评分会让用户在网络抖动时反复重来。
 */
export function scoreFingerprintOutputs(
  outputs: Output[],
  bank: Bank,
  detector: SharedDetector,
): Analysis {
  return analyzeSharedOutputs(outputs, bank, detector, { allowPartial: true })
}
