import type { AuthUser } from '@/stores/auth-store'

import { hasPermission } from './admin-permissions'
import { ROLE } from './roles'

export const SETTINGS_AREAS = [
  'site',
  'content',
  'request-policies',
  'support',
  'models',
  'billing',
  'operations',
  'auth',
  'security',
] as const

export type SettingsArea = (typeof SETTINGS_AREAS)[number]

const RESOURCE_BY_AREA: Record<SettingsArea, string> = {
  site: 'settings_site',
  content: 'settings_content',
  'request-policies': 'settings_policy',
  support: 'settings_support',
  models: 'settings_models',
  billing: 'settings_billing',
  operations: 'settings_operations',
  auth: 'settings_auth',
  security: 'settings_security',
}

const AREA_BASE_PATH: Record<SettingsArea, string> = {
  site: '/system-settings/site',
  content: '/system-settings/content',
  'request-policies': '/system-settings/request-policies',
  support: '/system-settings/support',
  models: '/system-settings/models',
  billing: '/system-settings/billing',
  operations: '/system-settings/operations',
  auth: '/system-settings/auth',
  security: '/system-settings/security',
}

const DEFAULT_SECTION: Record<SettingsArea, string> = {
  site: 'system-info',
  content: 'dashboard',
  'request-policies': 'routing',
  support: 'bot',
  models: 'global',
  billing: 'quota',
  operations: 'behavior',
  auth: 'basic-auth',
  security: 'rate-limit',
}

const PROTECTED_SECTIONS: Partial<Record<SettingsArea, readonly string[]>> = {
  auth: ['*'],
  security: ['*'],
  billing: ['payment', 'sponsor'],
  operations: ['email-pool', 'worker'],
  models: ['model-deployment'],
}

function requiresPricingWrite(area: SettingsArea, section?: string): boolean {
  return (
    (area === 'billing' &&
      (section === 'model-pricing' || section === 'group-pricing')) ||
    (area === 'models' && section === 'grok')
  )
}

function isRoot(user: AuthUser | null | undefined): boolean {
  return user?.role === ROLE.SUPER_ADMIN
}

export function canReadSettings(
  user: AuthUser | null | undefined,
  area: SettingsArea,
  section?: string
): boolean {
  if (!user) return false
  if (isRoot(user)) return true
  if (PROTECTED_SECTIONS[area]?.some((item) => item === '*' || item === section)) {
    return false
  }
  return hasPermission(user, RESOURCE_BY_AREA[area], 'read')
}

export function canWriteSettings(
  user: AuthUser | null | undefined,
  area: SettingsArea,
  section?: string
): boolean {
  if (!user) return false
  if (isRoot(user)) return true
  if (!canReadSettings(user, area, section)) return false
  if (requiresPricingWrite(area, section)) {
    return (
      hasPermission(user, RESOURCE_BY_AREA[area], 'write') &&
      hasPermission(user, 'option', 'pricing_write')
    )
  }
  return hasPermission(user, RESOURCE_BY_AREA[area], 'write')
}

export function canAccessSettings(user: AuthUser | null | undefined): boolean {
  return SETTINGS_AREAS.some((area) => canReadSettings(user, area))
}

export function getFirstAllowedSettingsUrl(
  user: AuthUser | null | undefined
): string | null {
  const area = SETTINGS_AREAS.find((item) => canReadSettings(user, item))
  return area
    ? `${AREA_BASE_PATH[area]}/${DEFAULT_SECTION[area]}`
    : null
}

export function canAccessSettingsPath(
  user: AuthUser | null | undefined,
  path: string
): boolean {
  const pathname = path.split(/[?#]/, 1)[0] ?? ''
  const segments = pathname.split('/').filter(Boolean)
  const baseIndex = segments.indexOf('system-settings')
  if (baseIndex < 0 || baseIndex + 1 >= segments.length) return false
  const area = segments[baseIndex + 1] as SettingsArea | undefined
  if (!area || !SETTINGS_AREAS.includes(area)) return false
  const section = segments[baseIndex + 2]
  return canReadSettings(user, area, section)
}
