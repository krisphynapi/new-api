import { describe, expect, it } from 'vitest'

import {
  REFERRAL_DECLARATION_FALLBACK,
  normalizeDeclarationLang,
  parseReferralDeclaration,
  resolveReferralDeclaration,
} from '../referral-declaration'

describe('parseReferralDeclaration (spec 192)', () => {
  it('parses a language map', () => {
    expect(parseReferralDeclaration({ en: 'A', zh: '中文' })).toEqual({
      en: 'A',
      zh: '中文',
    })
  })

  it('parses a JSON string payload', () => {
    expect(parseReferralDeclaration('{"en":"A"}')).toEqual({ en: 'A' })
  })

  it('treats legacy plain text as universal', () => {
    expect(parseReferralDeclaration('legacy text')).toEqual({
      '*': 'legacy text',
    })
  })

  it('drops empty values and non-objects', () => {
    expect(parseReferralDeclaration({ en: '  ', zh: '中文' })).toEqual({
      zh: '中文',
    })
    expect(parseReferralDeclaration(null)).toEqual({})
    expect(parseReferralDeclaration(42)).toEqual({})
  })
})

describe('normalizeDeclarationLang', () => {
  it('keeps traditional Chinese variants distinct', () => {
    expect(normalizeDeclarationLang('zh-TW')).toBe('zh-TW')
    expect(normalizeDeclarationLang('zh_HK')).toBe('zh-TW')
    expect(normalizeDeclarationLang('zh-CN')).toBe('zh')
    expect(normalizeDeclarationLang('en-US')).toBe('en')
  })
})

describe('resolveReferralDeclaration', () => {
  const declaration = { en: 'English', zh: '中文', 'zh-TW': '繁體' }

  it('picks the matching language', () => {
    expect(resolveReferralDeclaration(declaration, 'zh-CN')).toBe('中文')
    expect(resolveReferralDeclaration(declaration, 'zh-TW')).toBe('繁體')
  })

  it('falls back to english then to the builtin text', () => {
    expect(resolveReferralDeclaration(declaration, 'de-DE')).toBe('English')
    expect(resolveReferralDeclaration({}, 'zh')).toBe(
      REFERRAL_DECLARATION_FALLBACK
    )
  })

  it('prefers the universal legacy value over the builtin text', () => {
    expect(resolveReferralDeclaration({ '*': '通用' }, 'ja')).toBe('通用')
  })
})
