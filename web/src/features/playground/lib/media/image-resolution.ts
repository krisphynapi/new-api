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

export const IMAGE_RESOLUTION_TIERS = ['1K', '2K', '4K', '8K'] as const
export type ImageResolutionTier = (typeof IMAGE_RESOLUTION_TIERS)[number]

export const IMAGE_ASPECT_RATIOS = [
  '1:1',
  '3:4',
  '4:3',
  '2:3',
  '3:2',
  '9:16',
  '16:9',
] as const
export type ImageAspectRatio = (typeof IMAGE_ASPECT_RATIOS)[number]

// Canonical pixel sizes per resolution tier and aspect ratio. Dimensions are
// multiples of 16 so image providers do not round them unexpectedly.
const IMAGE_SIZE_TABLE: Record<
  ImageResolutionTier,
  Record<ImageAspectRatio, string>
> = {
  '1K': {
    '1:1': '1024x1024',
    '3:4': '960x1280',
    '4:3': '1280x960',
    '2:3': '832x1248',
    '3:2': '1248x832',
    '9:16': '720x1280',
    '16:9': '1280x720',
  },
  '2K': {
    '1:1': '2048x2048',
    '3:4': '1536x2048',
    '4:3': '2048x1536',
    '2:3': '1344x2016',
    '3:2': '2016x1344',
    '9:16': '1152x2048',
    '16:9': '2560x1440',
  },
  '4K': {
    '1:1': '4096x4096',
    '3:4': '3072x4096',
    '4:3': '4096x3072',
    '2:3': '2688x4032',
    '3:2': '4032x2688',
    '9:16': '2304x4096',
    '16:9': '3840x2160',
  },
  '8K': {
    '1:1': '8192x8192',
    '3:4': '6144x8192',
    '4:3': '8192x6144',
    '2:3': '5376x8064',
    '3:2': '8064x5376',
    '9:16': '4608x8192',
    '16:9': '7680x4320',
  },
}

export function imageSizeFor(
  tier: ImageResolutionTier,
  ratio: ImageAspectRatio
): string {
  return IMAGE_SIZE_TABLE[tier][ratio]
}

export type ParsedImageSize = {
  tier: ImageResolutionTier | null
  ratio: ImageAspectRatio | null
  custom: boolean
  auto: boolean
}

export function parseImageSize(size: string): ParsedImageSize {
  const value = (size || '').trim().toLowerCase()
  if (value === 'auto' || value === '') {
    return { tier: null, ratio: null, custom: false, auto: true }
  }
  for (const tier of IMAGE_RESOLUTION_TIERS) {
    for (const ratio of IMAGE_ASPECT_RATIOS) {
      if (IMAGE_SIZE_TABLE[tier][ratio].toLowerCase() === value) {
        return { tier, ratio, custom: false, auto: false }
      }
    }
  }
  return {
    tier: null,
    ratio: guessAspectRatio(value),
    custom: true,
    auto: false,
  }
}

export function guessAspectRatio(size: string): ImageAspectRatio | null {
  const match = /^(\d+)\s*[x*]\s*(\d+)$/i.exec((size || '').trim())
  if (!match) return null
  const width = Number(match[1])
  const height = Number(match[2])
  if (!(width > 0 && height > 0)) return null
  const target = width / height
  let best: ImageAspectRatio | null = null
  let bestDelta = Number.POSITIVE_INFINITY
  for (const ratio of IMAGE_ASPECT_RATIOS) {
    const [w, h] = ratio.split(':').map(Number)
    const delta = Math.abs(Math.log(target / (w / h)))
    if (delta < bestDelta) {
      bestDelta = delta
      best = ratio
    }
  }
  return best
}

export function normalizeCustomImageSize(input: string): string | null {
  const match = /^\s*(\d{2,5})\s*[xX×*]\s*(\d{2,5})\s*$/.exec(input)
  if (!match) return null
  const width = Number(match[1])
  const height = Number(match[2])
  if (width < 64 || height < 64 || width > 16384 || height > 16384) {
    return null
  }
  return `${width}x${height}`
}
