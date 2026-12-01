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
// 「系统设置」内层侧边栏的默认结构（spec 192 / 193）
//
// 说明：
//   - 这里刻意写成**静态**数据（不 import 各个 settings section registry），
//     否则会出现「编辑器 → 默认结构 → section registry → 编辑器」的循环依赖。
//   - title 存 i18n key，url 与各 section 的 path 一一对应；
//   - 未保存自定义结构时前端直接用内置导航，因此这里只是「编辑器初始内容」，
//     新增设置页不需要同步改这里也不会出错。
// ----------------------------------------------------------------------------
import type { SidebarStructureSection } from './structure'

type Leaf = { id: string; title: string; url: string }

function leaves(basePath: string, items: Array<[string, string]>): Leaf[] {
  return items.map(([id, title]) => ({
    id,
    title,
    url: `${basePath}/${id}`,
  }))
}

export function getDefaultSystemSettingsStructure(): SidebarStructureSection[] {
  return [
    {
      id: 'system-settings',
      items: [
        {
          id: 'site',
          title: 'Site & Branding',
          icon: 'settings',
          items: leaves('/system-settings/site', [
            ['system-info', 'System Information'],
            ['notice', 'System Notice'],
            ['header-navigation', 'Header navigation'],
            ['sidebar-modules', 'Sidebar modules'],
          ]),
        },
        {
          id: 'auth',
          title: 'Authentication',
          icon: 'shield',
          items: leaves('/system-settings/auth', [
            ['basic-auth', 'Basic Authentication'],
            ['oauth', 'OAuth Integrations'],
            ['passkey', 'Passkey Authentication'],
            ['bot-protection', 'Bot Protection'],
            ['custom-oauth', 'Custom OAuth'],
          ]),
        },
        {
          // spec 192：原「计费与支付」已拆成「计费」「支付」两个母项
          id: 'billing',
          title: 'Billing',
          icon: 'creditcard',
          items: leaves('/system-settings/billing', [
            ['quota', 'Quota Settings'],
            ['currency', 'Currency & Display'],
            ['model-pricing', 'Model Pricing'],
            ['group-pricing', 'Group Pricing'],
          ]),
        },
        {
          id: 'payment',
          title: 'Payment',
          icon: 'wallet',
          items: leaves('/system-settings/billing', [
            ['payment', 'Payment Gateway'],
            ['checkin', 'Check-in Rewards'],
            ['sponsor', 'Sponsor management'],
          ]),
        },
        {
          id: 'models',
          title: 'Models',
          icon: 'box',
          items: leaves('/system-settings/models', [
            ['global', 'Global Model Configuration'],
            ['gemini', 'Gemini'],
            ['claude', 'Claude'],
            ['grok', 'Grok'],
            ['model-deployment', 'Model Deployment'],
          ]),
        },
        {
          id: 'policies',
          title: 'Request policies',
          icon: 'folder-tree',
          items: leaves('/system-settings/request-policies', [
            ['filtering', 'Request checks'],
            ['routing', 'Sessions and retries'],
            ['health', 'Channel health'],
          ]),
        },
        {
          id: 'security',
          title: 'Security & Limits',
          icon: 'shield',
          items: leaves('/system-settings/security', [
            ['rate-limit', 'Rate Limiting'],
            ['ssrf', 'SSRF Protection'],
            ['token-limits', 'Token Limits'],
          ]),
        },
        {
          id: 'content',
          title: 'Console Content',
          icon: 'layers',
          items: leaves('/system-settings/content', [
            ['dashboard', 'Data Dashboard'],
            ['announcements', 'Announcements'],
            ['api-info', 'API Addresses'],
            ['faq', 'FAQ'],
            ['uptime-kuma', 'Uptime Kuma'],
            ['recharge', 'Recharge Notice'],
            ['chat', 'Chat Presets'],
            ['drawing', 'Drawing'],
            ['referral-declaration', 'Referral Declaration'],
          ]),
        },
        {
          id: 'operations',
          title: 'Operations',
          icon: 'wrench',
          items: leaves('/system-settings/operations', [
            ['behavior', 'System Behavior'],
            ['alerts', 'Monitoring & Alerts'],
            ['email', 'SMTP Email'],
            ['worker', 'Worker Proxy'],
            ['logs', 'Log Maintenance'],
            ['performance', 'Performance'],
            ['update-checker', 'System maintenance'],
          ]),
        },
      ],
    },
  ]
}
