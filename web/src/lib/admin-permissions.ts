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
import type { AuthUser } from '@/stores/auth-store'

import { ROLE } from './roles'

export type AdminPermissionMatrix = Record<string, Record<string, boolean>>
export type AdminCapabilities = AdminPermissionMatrix

export const ADMIN_PERMISSION_RESOURCES = {
  AUDIT: 'audit',
  CHANNEL: 'channel',
  TASK_PLUGIN: 'task_plugin',
  // spec 064
  USER: 'user',
  RICE: 'rice',
  QQ_BINDING: 'qq_binding',
  TELEGRAM_BINDING: 'telegram_binding',
  LUCKY_WHEEL: 'lucky_wheel',
  PRIORITY_QUEUE: 'priority_queue',
  INJECTION: 'injection',
} as const

export const ADMIN_PERMISSION_ACTIONS = {
  READ: 'read',
  WRITE: 'write',
  // spec 074：sensitive_write 拆成 6 个细权限（与后端 service/authz/resources_channel.go 一致）
  CREATE: 'create',
  DELETE: 'delete',
  KEY_WRITE: 'key_write',
  BASE_URL_WRITE: 'base_url_write',
  OVERRIDE_WRITE: 'override_write',
  UPSTREAM_OPS: 'upstream_ops',
  SECRET_VIEW: 'secret_view',
  // spec 064：渠道上游 API 地址单独可控
  BASE_URL_VIEW: 'base_url_view',
  // spec 064：调整用户余额（默认只有 root）
  QUOTA_WRITE: 'quota_write',
  USER_STATUS_WRITE: 'status_write',
  USER_TWO_FA_RESET: 'two_fa_reset',
  USER_PRE_DELETE: 'pre_delete',
  USER_ROLE_MANAGE: 'role_manage',
  CONFIGURE: 'configure',
  BIND: 'bind',
  UNBIND: 'unbind',
  REVOKE: 'revoke',
  GRANT: 'grant',
  OPERATE: 'operate',
} as const

// Presentation-only risk labels for the administrator permission editor. The
// backend catalog remains the source of permission definitions and enforcement.
export const ADMIN_HIGH_RISK_PERMISSION_KEYS: ReadonlySet<string> = new Set([
  `${ADMIN_PERMISSION_RESOURCES.USER}:${ADMIN_PERMISSION_ACTIONS.USER_STATUS_WRITE}`,
  `${ADMIN_PERMISSION_RESOURCES.USER}:${ADMIN_PERMISSION_ACTIONS.DELETE}`,
  `${ADMIN_PERMISSION_RESOURCES.USER}:${ADMIN_PERMISSION_ACTIONS.CREATE}`,
  `${ADMIN_PERMISSION_RESOURCES.USER}:${ADMIN_PERMISSION_ACTIONS.USER_TWO_FA_RESET}`,
  `${ADMIN_PERMISSION_RESOURCES.USER}:${ADMIN_PERMISSION_ACTIONS.USER_PRE_DELETE}`,
  `${ADMIN_PERMISSION_RESOURCES.USER}:${ADMIN_PERMISSION_ACTIONS.USER_ROLE_MANAGE}`,
  `${ADMIN_PERMISSION_RESOURCES.USER}:${ADMIN_PERMISSION_ACTIONS.QUOTA_WRITE}`,
  `${ADMIN_PERMISSION_RESOURCES.QQ_BINDING}:${ADMIN_PERMISSION_ACTIONS.UNBIND}`,
  `${ADMIN_PERMISSION_RESOURCES.TELEGRAM_BINDING}:${ADMIN_PERMISSION_ACTIONS.UNBIND}`,
  `${ADMIN_PERMISSION_RESOURCES.CHANNEL}:${ADMIN_PERMISSION_ACTIONS.DELETE}`,
  `${ADMIN_PERMISSION_RESOURCES.CHANNEL}:${ADMIN_PERMISSION_ACTIONS.CREATE}`,
  `${ADMIN_PERMISSION_RESOURCES.CHANNEL}:${ADMIN_PERMISSION_ACTIONS.OPERATE}`,
  `${ADMIN_PERMISSION_RESOURCES.CHANNEL}:${ADMIN_PERMISSION_ACTIONS.SECRET_VIEW}`,
  `${ADMIN_PERMISSION_RESOURCES.CHANNEL}:${ADMIN_PERMISSION_ACTIONS.KEY_WRITE}`,
  `${ADMIN_PERMISSION_RESOURCES.CHANNEL}:${ADMIN_PERMISSION_ACTIONS.BASE_URL_WRITE}`,
  `${ADMIN_PERMISSION_RESOURCES.CHANNEL}:${ADMIN_PERMISSION_ACTIONS.OVERRIDE_WRITE}`,
  `${ADMIN_PERMISSION_RESOURCES.CHANNEL}:${ADMIN_PERMISSION_ACTIONS.UPSTREAM_OPS}`,
  'model:write',
  'group:write',
  'deployment:write',
  'option:write',
  'ops:write',
  'settings_policy:write',
  'settings_models:write',
  'settings_billing:write',
  'settings_operations:write',
  'settings_auth:write',
  'settings_security:write',
  'risk:write',
  'risk_event:handle',
  'risk_block:block',
  'risk_ban:ban',
  'risk_unban:unban',
  'risk_settings:configure',
  'rice:configure',
  'lucky_wheel:configure',
  'lucky_wheel:grant',
  'priority_queue:configure',
  'injection:configure',
  'injection:operate',
  'task_plugin:bind',
  'option:compliance_write',
])

// The role whose baseline grants are used as defaults in the permission editor.
export const ADMIN_ROLE_KEY = 'admin'

// The permission catalog (resources, actions, labels and role baselines) is owned
// by the backend authz package and fetched from GET /api/authz/catalog. It is
// intentionally NOT duplicated here so the schema stays defined in one place.
// These types mirror the backend JSON shape.
export interface PermissionActionDef {
  action: string
  label_key: string
  description_key: string
  /**
   * spec 339：标记「此权限能凭空产生或改变额度/资产」。
   * 由后端 authz.Catalog() 统一派生，授权界面据此显示醒目警示。
   */
  economic?: boolean
}

export interface PermissionResourceDef {
  resource: string
  label_key: string
  actions: PermissionActionDef[]
}

export interface PermissionResourceGroup {
  key: string
  labelKey: string
  resources: PermissionResourceDef[]
}

const ADMIN_PERMISSION_GROUPS: Array<{
  key: string
  labelKey: string
  resources: string[]
}> = [
  {
    key: 'users-security',
    labelKey: 'Users & Account Security',
    resources: ['user', 'qq_binding', 'telegram_binding'],
  },
  {
    key: 'channels-integrations',
    labelKey: 'Channels & Integrations',
    resources: ['channel', 'task_plugin', 'injection', 'wild_monkey'],
  },
  {
    key: 'models-routing',
    labelKey: 'Models & Routing',
    resources: ['model', 'group'],
  },
  {
    key: 'billing-assets',
    labelKey: 'Billing & User Assets',
    resources: [
      'billing_plan',
      'billing_order',
      'billing_subscription',
      'billing_recharge',
      'billing_refund',
      'redemption',
      'rice',
      'lucky_wheel',
    ],
  },
  {
    key: 'system-operations',
    labelKey: 'System & Operations',
    resources: [
      'settings_site',
      'settings_content',
      'settings_policy',
      'settings_support',
      'settings_models',
      'settings_billing',
      'settings_operations',
      'settings_auth',
      'settings_security',
      'option',
      'ops',
      'deployment',
      'priority_queue',
    ],
  },
  {
    key: 'risk-compliance',
    labelKey: 'Risk & Compliance',
    resources: [
      'risk',
      'risk_event',
      'risk_block',
      'risk_ban',
      'risk_unban',
      'risk_settings',
      'risk_scan',
    ],
  },
  {
    key: 'logs-analytics',
    labelKey: 'Logs & Analytics',
    resources: ['log', 'user_stats', 'audit'],
  },
  {
    key: 'support-feedback',
    labelKey: 'Support & Feedback',
    resources: ['ticket', 'survey'],
  },
]

export function groupPermissionResources(
  resources: PermissionResourceDef[]
): PermissionResourceGroup[] {
  const byId = new Map(
    resources.map((resource) => [resource.resource, resource])
  )
  const assigned = new Set<string>()
  const groups = ADMIN_PERMISSION_GROUPS.map((group) => ({
    key: group.key,
    labelKey: group.labelKey,
    resources: group.resources.flatMap((id) => {
      const resource = byId.get(id)
      if (!resource) return []
      assigned.add(id)
      return [resource]
    }),
  })).filter((group) => group.resources.length > 0)

  const other = resources.filter((resource) => !assigned.has(resource.resource))
  if (other.length > 0) {
    groups.push({
      key: 'other-permissions',
      labelKey: 'Other Permissions',
      resources: other,
    })
  }
  return groups
}

export interface PermissionRoleDef {
  key: string
  name: string
  built_in: boolean
  superuser: boolean
  grants: AdminPermissionMatrix
}

export interface PermissionCatalog {
  resources: PermissionResourceDef[]
  roles: PermissionRoleDef[]
}

export const EMPTY_PERMISSION_CATALOG: PermissionCatalog = {
  resources: [],
  roles: [],
}

export function hasPermission(
  user: AuthUser | null | undefined,
  resource: string,
  action: string
): boolean {
  if (!user) return false
  if (user.role === ROLE.SUPER_ADMIN) return true
  return user.permissions?.admin_permissions?.[resource]?.[action] === true
}

// roleGrants returns the baseline grant matrix for the given role key.
export function roleGrants(
  catalog: PermissionCatalog,
  roleKey: string
): AdminPermissionMatrix {
  return catalog.roles.find((role) => role.key === roleKey)?.grants ?? {}
}

// normalizeAdminPermissions produces a full matrix for the catalog, filling any
// value missing from `value` with the admin role's baseline grant.
export function normalizeAdminPermissions(
  value: AdminPermissionMatrix | null | undefined,
  catalog: PermissionCatalog
): AdminPermissionMatrix {
  const baseline = roleGrants(catalog, ADMIN_ROLE_KEY)
  const normalized: AdminPermissionMatrix = {}
  for (const resource of catalog.resources) {
    const actions: Record<string, boolean> = {}
    for (const action of resource.actions) {
      actions[action.action] =
        value?.[resource.resource]?.[action.action] ??
        baseline[resource.resource]?.[action.action] ??
        false
    }
    normalized[resource.resource] = actions
  }
  return normalized
}

// permissionMatrixToScopes lists the granted cells of a matrix as sorted
// `resource:action` scope keys.
export function permissionMatrixToScopes(
  matrix: AdminPermissionMatrix
): string[] {
  const scopes: string[] = []
  for (const [resource, actions] of Object.entries(matrix)) {
    for (const [action, granted] of Object.entries(actions)) {
      if (granted) scopes.push(`${resource}:${action}`)
    }
  }
  return scopes.sort()
}

// scopesToPermissionMatrix is the inverse of permissionMatrixToScopes; keys
// without a separator are ignored.
export function scopesToPermissionMatrix(
  scopes: readonly string[]
): AdminPermissionMatrix {
  const matrix: AdminPermissionMatrix = {}
  for (const scope of scopes) {
    const separator = scope.indexOf(':')
    if (separator <= 0) continue
    const resource = scope.slice(0, separator)
    const action = scope.slice(separator + 1)
    matrix[resource] = { ...matrix[resource], [action]: true }
  }
  return matrix
}
