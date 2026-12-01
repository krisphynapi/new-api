import { describe, expect, it } from 'vitest'

import { getDefaultSystemSettingsStructure } from '@/features/sidebar-customization/default-system-structure'

describe('system settings sidebar (spec 192)', () => {
  const structure = getDefaultSystemSettingsStructure()

  it('exposes a single system-settings section', () => {
    expect(structure).toHaveLength(1)
    expect(structure[0].id).toBe('system-settings')
  })

  it('splits billing and payment into separate parents', () => {
    const parents = structure[0].items ?? []
    const billing = parents.find((item) => item.id === 'billing')
    const payment = parents.find((item) => item.id === 'payment')
    expect(billing).toBeTruthy()
    expect(payment).toBeTruthy()
    expect(billing?.items?.map((item) => item.url)).toEqual([
      '/system-settings/billing/quota',
      '/system-settings/billing/currency',
      '/system-settings/billing/model-pricing',
      '/system-settings/billing/group-pricing',
    ])
    expect(payment?.items?.map((item) => item.url)).toEqual([
      '/system-settings/billing/payment',
      '/system-settings/billing/checkin',
      '/system-settings/billing/sponsor',
    ])
  })

  it('keeps every child url scoped to system settings', () => {
    for (const parent of structure[0].items ?? []) {
      for (const child of parent.items ?? []) {
        expect(child.url?.startsWith('/system-settings/')).toBe(true)
      }
    }
  })
})
