import { describe, expect, it } from 'vitest'

import {
  parseProtocolConversionRules,
  serializeProtocolConversionRules,
  PROTOCOL_RULE_OPTIONS,
} from '../api-key-form'

describe('protocol conversion rules', () => {
  describe('parseProtocolConversionRules', () => {
    it('returns an empty list for empty, null or blank values', () => {
      expect(parseProtocolConversionRules('')).toEqual([])
      expect(parseProtocolConversionRules(null)).toEqual([])
      expect(parseProtocolConversionRules(undefined)).toEqual([])
      expect(parseProtocolConversionRules('   ')).toEqual([])
    })

    it('maps the legacy chat_to_responses value to a single rule', () => {
      expect(parseProtocolConversionRules('chat_to_responses')).toEqual([
        { from: 'chat', to: 'responses' },
      ])
    })

    it('parses a JSON rule array', () => {
      const value =
        '[{"from":"chat","to":"responses"},{"from":"responses","to":"claude"}]'
      expect(parseProtocolConversionRules(value)).toEqual([
        { from: 'chat', to: 'responses' },
        { from: 'responses', to: 'claude' },
      ])
    })

    it('returns an empty list for invalid JSON or non-array payloads', () => {
      expect(parseProtocolConversionRules('not json')).toEqual([])
      expect(parseProtocolConversionRules('{"from":"chat"}')).toEqual([])
      expect(parseProtocolConversionRules('42')).toEqual([])
    })

    it('drops entries with missing from/to and caps the list length', () => {
      const rules = Array.from({ length: 10 }, (_, i) => ({
        from: `p${i}`,
        to: 'chat',
      }))
      const parsed = parseProtocolConversionRules(JSON.stringify(rules))
      expect(parsed).toHaveLength(8)
    })

    it('keeps entries when only one side is a string', () => {
      const parsed = parseProtocolConversionRules(
        '[{"from":"chat"},{"from":"gemini","to":"chat"}]'
      )
      expect(parsed).toEqual([{ from: 'gemini', to: 'chat' }])
    })
  })

  describe('serializeProtocolConversionRules', () => {
    it('returns an empty string when no rules are configured', () => {
      expect(serializeProtocolConversionRules([])).toBe('')
    })

    it('round-trips rules through serialize and parse', () => {
      const rules = [
        { from: 'chat', to: 'gemini' },
        { from: 'gemini', to: 'chat' },
      ]
      const parsed = parseProtocolConversionRules(
        serializeProtocolConversionRules(rules)
      )
      expect(parsed).toEqual(rules)
    })
  })

  it('exposes the four supported protocols', () => {
    expect(PROTOCOL_RULE_OPTIONS.map((o) => o.value)).toEqual([
      'chat',
      'responses',
      'claude',
      'gemini',
    ])
  })
})
