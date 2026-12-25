import { describe, expect, test } from 'vitest'

import {
  IMAGE_ASPECT_RATIOS,
  IMAGE_RESOLUTION_TIERS,
  guessAspectRatio,
  imageSizeFor,
  normalizeCustomImageSize,
  parseImageSize,
} from '../image-resolution'

describe('image resolution presets', () => {
  test('covers 1K/2K/4K/8K across every aspect ratio', () => {
    const sizes = new Set<string>()
    for (const tier of IMAGE_RESOLUTION_TIERS) {
      for (const ratio of IMAGE_ASPECT_RATIOS) {
        const size = imageSizeFor(tier, ratio)
        expect(size).toMatch(/^\d{3,4}x\d{3,4}$/)
        sizes.add(size)
      }
    }
    expect(sizes.size).toBe(
      IMAGE_RESOLUTION_TIERS.length * IMAGE_ASPECT_RATIOS.length
    )
    expect(imageSizeFor('1K', '1:1')).toBe('1024x1024')
    expect(imageSizeFor('2K', '1:1')).toBe('2048x2048')
    expect(imageSizeFor('4K', '1:1')).toBe('4096x4096')
    expect(imageSizeFor('8K', '1:1')).toBe('8192x8192')
    expect(imageSizeFor('2K', '16:9')).toBe('2560x1440')
  })

  test('parses canonical presets, auto and custom sizes', () => {
    expect(parseImageSize('2048x2048')).toEqual({
      tier: '2K',
      ratio: '1:1',
      custom: false,
      auto: false,
    })
    expect(parseImageSize('auto')).toMatchObject({ auto: true })
    expect(parseImageSize('1000x1000')).toMatchObject({
      custom: true,
      ratio: '1:1',
    })
    expect(guessAspectRatio('1920x1080')).toBe('16:9')
  })

  test('normalizes valid custom dimensions and rejects broken input', () => {
    expect(normalizeCustomImageSize('2048x1536')).toBe('2048x1536')
    expect(normalizeCustomImageSize('2560 X 1440')).toBe('2560x1440')
    expect(normalizeCustomImageSize('1024×1024')).toBe('1024x1024')
    expect(normalizeCustomImageSize('12x12')).toBeNull()
    expect(normalizeCustomImageSize('abc')).toBeNull()
  })
})
