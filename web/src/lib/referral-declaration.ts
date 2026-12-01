/*
Copyright (C) 2023-2026 QuantumNous

This program is free software: you can redistribute it and/or modify
it under the terms of the GNU Affero General Public License as
published by the Free Software Foundation, either version 3 of the
License, or (at your option) any later version.

This program is distributed in the hope that it will be useful,
but WITHOUT ANY WARRANTY; without even the implied warranty of
MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE. See the
GNU Affero General Public License for more details.

You should have received a copy of the GNU Affero General Public License
along with this program. If not, see <https://www.gnu.org/licenses/>.

For commercial licensing, please contact support@quantumnous.com
*/
// ----------------------------------------------------------------------------
// 推荐声明多语言解析（spec 192）
//
// 后端 /api/status 下发 语言 → 文案 的映射（ReferralDeclaration）。
// 这里做与后端一致的兜底：目标语言 → 基础语言 → 英文 → 通用(*) → 任意非空。
// ----------------------------------------------------------------------------

export const REFERRAL_DECLARATION_FALLBACK =
  'I declare that I will not create fake accounts (multi-accounting), invite inactive users, or engage in any activity aimed at abusing or farming quota. I understand that violating these terms may lead to quota clawback, account pre-deletion, or permanent account termination.'

export const REFERRAL_DECLARATION_LANGUAGES = [
  'en',
  'zh',
  'zh-TW',
  'ja',
  'fr',
  'ru',
  'vi',
] as const

export type ReferralDeclarationMap = Record<string, string>

/** 把后端字段（对象或 JSON 字符串）解析成 语言 → 文案。 */
export function parseReferralDeclaration(raw: unknown): ReferralDeclarationMap {
  if (!raw) return {}
  let value: unknown = raw
  if (typeof raw === 'string') {
    const trimmed = raw.trim()
    if (!trimmed) return {}
    if (!trimmed.startsWith('{')) {
      // 旧数据：一段纯文本，视为所有语言通用。
      return { '*': trimmed }
    }
    try {
      value = JSON.parse(trimmed)
    } catch {
      return { '*': trimmed }
    }
  }
  if (!value || typeof value !== 'object') return {}
  const out: ReferralDeclarationMap = {}
  for (const [lang, text] of Object.entries(value as Record<string, unknown>)) {
    if (typeof text !== 'string') continue
    const key = lang.trim()
    const trimmed = text.trim()
    if (!key || !trimmed) continue
    out[key] = trimmed
  }
  return out
}

/** 与后端 normalizeReferralLang 保持一致。 */
export function normalizeDeclarationLang(lang: string): string {
  const cleaned = (lang || '').trim().replaceAll('_', '-')
  if (!cleaned) return 'en'
  const [base, region] = cleaned.split('-')
  if (!region) return base.toLowerCase()
  if (base.toLowerCase() === 'zh') {
    return ['TW', 'HK', 'MO'].includes(region.toUpperCase()) ? 'zh-TW' : 'zh'
  }
  return base.toLowerCase()
}

/** 按当前语言取声明文案。 */
export function resolveReferralDeclaration(
  declaration: ReferralDeclarationMap,
  lang: string
): string {
  if (!declaration || Object.keys(declaration).length === 0) {
    return REFERRAL_DECLARATION_FALLBACK
  }
  const normalized = normalizeDeclarationLang(lang)
  const candidates: string[] = [normalized]
  const base = normalized.split('-')[0]
  if (base && base !== normalized) candidates.push(base)
  candidates.push('en', '*')

  for (const key of candidates) {
    const text = declaration[key]?.trim()
    if (text) return text
  }
  const anyText = Object.values(declaration).find((text) => text.trim())
  return anyText?.trim() || REFERRAL_DECLARATION_FALLBACK
}
