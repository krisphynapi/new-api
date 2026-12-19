import { describe, expect, it } from 'vitest'

import {
  canAccessSettings,
  canAccessSettingsPath,
  canReadSettings,
  canWriteSettings,
  getFirstAllowedSettingsUrl,
} from '../settings-permissions'
import type { AuthUser } from '@/stores/auth-store'

const admin = (permissions: AuthUser['permissions']): AuthUser => ({
  id: 2,
  username: 'admin',
  role: 10,
  permissions,
})

const grant = (resource: string, action: string) => ({
  admin_permissions: { [resource]: { [action]: true } },
})

describe('settings permissions', () => {
  it('allows root to read and write every section', () => {
    const root = admin(undefined)
    root.role = 100
    expect(canReadSettings(root, 'auth')).toBe(true)
    expect(canWriteSettings(root, 'billing', 'payment')).toBe(true)
    expect(getFirstAllowedSettingsUrl(root)).toBe('/system-settings/site/system-info')
  })

  it('requires read independently and allows site read without writes', () => {
    const reader = admin(grant('settings_site', 'read'))
    expect(canAccessSettings(reader)).toBe(true)
    expect(canReadSettings(reader, 'site')).toBe(true)
    expect(canWriteSettings(reader, 'site')).toBe(false)
    expect(getFirstAllowedSettingsUrl(reader)).toBe('/system-settings/site/system-info')
    expect(canReadSettings(admin(grant('settings_site', 'write')), 'site')).toBe(false)
  })

  it('fails closed on protected settings and unknown direct routes', () => {
    const full = admin({ admin_permissions: {
      settings_billing: { read: true, write: true },
      settings_operations: { read: true, write: true },
      settings_models: { read: true, write: true },
      settings_auth: { read: true, write: true },
    } })
    expect(canReadSettings(full, 'billing', 'payment')).toBe(false)
    expect(canWriteSettings(full, 'operations', 'worker')).toBe(false)
    expect(canWriteSettings(full, 'models', 'model-deployment')).toBe(false)
    expect(canReadSettings(full, 'auth')).toBe(false)
    expect(canAccessSettingsPath(full, '/system-settings/billing/payment?x=1')).toBe(false)
    expect(canAccessSettingsPath(full, '/system-settings/operations/logs#top')).toBe(true)
    expect(canAccessSettingsPath(full, '/system-settings/unknown/foo')).toBe(false)
  })

  it('routes content-only readers to their allowed area', () => {
    const reader = admin(grant('settings_content', 'read'))
    expect(getFirstAllowedSettingsUrl(reader)).toBe('/system-settings/content/dashboard')
    expect(canAccessSettingsPath(reader, '/system-settings/site/system-info')).toBe(false)
  })
})
