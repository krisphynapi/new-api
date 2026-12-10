/**
 * 数字指纹特征计算。
 *
 * 移植自 Dubias（https://github.com/Ikaleio/dubias，MIT License）的 shared/fingerprint-core.js。
 * 保留原算法与常量，仅补 TypeScript 类型；改动算法会让本站结论与官方页面不可比。
 */

export const VALUE_MIN = 1
export const VALUE_MAX = 355
export const DIMENSION = VALUE_MAX - VALUE_MIN + 1
export const ALPHA = 0.5

export function parseNumbers(text: string): number[] {
  const runs: number[][] = []
  let current: number[] = []
  let previousEnd = 0
  for (const match of String(text).matchAll(/\d+/g)) {
    const separator = String(text).slice(previousEnd, match.index)
    const value = Number(match[0])
    if (current.length && /\p{L}/u.test(separator)) {
      runs.push(current)
      current = []
    }
    if (value >= VALUE_MIN && value <= VALUE_MAX) current.push(value)
    previousEnd = match.index + match[0].length
  }
  if (current.length) runs.push(current)
  return runs.reduce((best, run) => (run.length > best.length ? run : best), [])
}

/**
 * 进入指纹的那一段：回答里前 expectedCount 个有效数字。
 * 有的模型会写超过要求的数量；入库与评分都在这里截断，保证同模型的参考回答与检测回答覆盖同一段序列。
 */
export function requestedNumbers(numbers: number[], expectedCount: number): number[] {
  return expectedCount > 0 ? numbers.slice(0, expectedCount) : numbers
}

export function countNumbers(numbers: number[]): number[] {
  const counts = Array<number>(DIMENSION).fill(0)
  numbers.forEach((number) => {
    counts[number - VALUE_MIN] += 1
  })
  return counts
}

function mean(values: number[]): number {
  return values.reduce((total, value) => total + value, 0) / values.length
}

function dot(left: number[], right: number[]): number {
  let value = 0
  for (let index = 0; index < left.length; index += 1) value += left[index] * right[index]
  return value
}

function norm(values: number[]): number {
  return Math.sqrt(dot(values, values))
}

function normalized(values: number[]): number[] {
  const scale = Math.max(norm(values), 1e-12)
  return values.map((value) => value / scale)
}

function subtractBasis(values: number[], basis: number[][]): number[] {
  const output = values.slice()
  for (const vector of basis) {
    const projection = dot(output, vector)
    for (let index = 0; index < output.length; index += 1) output[index] -= projection * vector[index]
  }
  return output
}

export function hellingerFeature(counts: number[]): number[] {
  const total = counts.reduce((sum, value) => sum + value, 0) + ALPHA * DIMENSION
  return counts.map((value) => Math.sqrt((value + ALPHA) / total))
}

function splitIntoFour(values: number[]): number[][] {
  const base = Math.floor(values.length / 4)
  const remainder = values.length % 4
  const chunks: number[][] = []
  let start = 0
  for (let index = 0; index < 4; index += 1) {
    const size = base + (index < remainder ? 1 : 0)
    chunks.push(values.slice(start, start + size))
    start += size
  }
  return chunks
}

export function orderedBlockFeature(numbers: number[]): number[] {
  const pieces: number[] = []
  for (const chunk of splitIntoFour(numbers)) {
    const bins = Array<number>(16).fill(0.5)
    for (const value of chunk) {
      const index = Math.min(15, Math.floor(((value - 1) / 355) * 16))
      bins[index] += 1
    }
    const total = bins.reduce((sum, value) => sum + value, 0)
    pieces.push(...bins.map((value) => Math.sqrt(value / total)))
  }
  const lastDigits = Array<number>(10).fill(0.5)
  numbers.forEach((value) => {
    lastDigits[value % 10] += 1
  })
  const lastTotal = lastDigits.reduce((sum, value) => sum + value, 0)
  pieces.push(...lastDigits.map((value) => Math.sqrt(value / lastTotal)))
  return pieces
}
