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
import type { SidebarStructureSection } from './structure'

/**
 * 默认侧边栏结构（spec 182）。
 *
 * title 存的是 **i18n key**（与界面其它文案一致），渲染时用 t() 翻译；
 * 管理员改名后写入的是字面量，t() 找不到就原样返回，两种写法都能工作。
 *
 * 这份定义是「编辑器里的初始内容」，让管理员第一次打开就能看到现状并在其上
 * 调整，而不是面对一个空列表。
 */
export const DEFAULT_SIDEBAR_STRUCTURE: SidebarStructureSection[] = [
  {
    id: 'chat',
    items: [
      {
        id: 'playground',
        title: 'Playground',
        url: '/playground',
        icon: 'flask',
      },
      { id: 'chat', title: 'Chat', url: '/chat', icon: 'message' },
    ],
  },
  {
    id: 'general',
    items: [
      {
        id: 'overview',
        title: 'Overview',
        url: '/dashboard/overview',
        icon: 'activity',
      },
      {
        id: 'dashboard',
        title: 'Dashboard',
        url: '/dashboard/models',
        icon: 'dashboard',
      },
      {
        id: 'model-monitoring',
        title: 'Model Monitoring',
        icon: 'monitor-cog',
        items: [
          {
            id: 'model-status',
            title: 'Model Status',
            url: '/model-monitor',
            icon: 'heart',
          },
          // spec 192：模型能力挂在模型监控下，仅 root 可见。
        ],
      },
      { id: 'keys', title: 'API Keys', url: '/keys', icon: 'key' },
      // Market：站内卡密市场，所有登录用户可见。
      { id: 'market', title: 'Market', url: '/market', icon: 'store' },
      // spec 340：注入中心（原名野生猴子）—— 用户自配上游、按流量计费，
      // 请求抵达上游前可被看清与改写。与 API 密钥同属「常规」分组。
      // id 保持不变：用户已保存的侧边栏结构按 id 索引。
      {
        id: 'wild-monkey',
        title: 'Injection Center',
        url: '/inject-center',
        icon: 'paw',
      },
      {
        id: 'logs',
        title: 'Logs',
        icon: 'file',
        items: [
          {
            id: 'usage-logs',
            title: 'Usage Logs',
            url: '/usage-logs/common',
            icon: 'file',
          },
          {
            id: 'audit-logs',
            title: 'Audit Logs',
            url: '/usage-logs/audit',
            icon: 'clipboard',
          },
          {
            id: 'drawing-logs',
            title: 'Drawing Logs',
            url: '/usage-logs/drawing',
            icon: 'image',
          },
          {
            id: 'task-logs',
            title: 'Task Logs',
            url: '/usage-logs/task',
            icon: 'list',
          },
        ],
      },
      {
        id: 'media-processing',
        title: 'Media Processing',
        icon: 'image',
        items: [
          // spec 250：图像工作台（合并原「图像处理」与「生图工作台」）
          {
            id: 'media-workbench',
            title: 'Image Workbench',
            url: '/image-generator/workbench',
            icon: 'layers',
          },
          {
            id: 'media-audio',
            title: 'Audio Processing',
            url: '/image-generator/audio',
            icon: 'audio-lines',
          },
          {
            id: 'media-video',
            title: 'Video Processing',
            url: '/image-generator/video',
            icon: 'clapperboard',
          },
        ],
      },
    ],
  },
  {
    id: 'personal',
    items: [
      // spec 315：工单放在钱包上方，方便用户在消费后直接反馈问题。
      {
        id: 'tickets',
        title: 'Support tickets',
        url: '/tickets',
        icon: 'life-buoy',
      },
      { id: 'wallet', title: 'Wallet', url: '/wallet', icon: 'wallet' },
      { id: 'profile', title: 'Profile', url: '/profile', icon: 'user' },
      {
        id: 'security',
        title: 'Security & Access',
        url: '/security',
        icon: 'shield',
      },
      {
        id: 'system-activity',
        title: 'System Activity',
        icon: 'activity',
        items: [
          {
            // spec 251：问卷调查（用户填写，管理员可管理）。
            id: 'questionnaires',
            title: 'Questionnaires',
            url: '/questionnaires',
            icon: 'list-checks',
          },
        ],
      },
    ],
  },
  {
    id: 'admin',
    items: [
      { id: 'channels', title: 'Channels', url: '/channels', icon: 'radio' },
      {
        id: 'upstream-accounts',
        title: 'Upstream Accounts',
        url: '/upstream-accounts',
        icon: 'globe',
        required_role: 100,
      },
      { id: 'models', title: 'Models', url: '/models/metadata', icon: 'box' },
      {
        // access_v2：用户列表 / 洞察与访问控制 收进同一页
        id: 'user-center',
        title: 'Users & Access',
        url: '/users',
        icon: 'users',
      },
      {
        // spec 315：工单处理（回复用户、改状态）。
        id: 'ticket-admin',
        title: 'Support tickets',
        url: '/tickets/admin',
        icon: 'life-buoy',
      },
      {
        id: 'model-management',
        title: 'Model Management',
        icon: 'heart',
        required_role: 100,
        items: [
          {
            id: 'status-management',
            title: 'Status Management',
            url: '/monitor-admin',
            icon: 'gauge',
            required_role: 100,
          },
        ],
      },
      {
        // spec 289：兑换码 / 订阅套餐 / 订单流水合并为「商品与支付」单页。
        id: 'commerce',
        title: 'Commerce & Payments',
        url: '/commerce',
        icon: 'shopping-bag',
      },
      {
        id: 'system-info',
        title: 'System Info',
        url: '/system-info',
        icon: 'server',
        required_role: 100,
      },
      {
        id: 'task-plugins',
        title: 'Task Plugins',
        url: '/task-plugins',
        icon: 'plug',
        required_role: 100,
      },
      {
        id: 'request-processing',
        title: 'Request processing',
        url: '/request-processing',
        icon: 'workflow',
      },
      {
        id: 'lucky-wheel-admin',
        title: 'Game Management',
        url: '/lucky-wheel-admin',
        icon: 'sparkles',
        required_role: 100,
      },
      {
        id: 'system-settings',
        title: 'System Settings',
        url: '/system-settings/site',
        icon: 'settings',
      },
    ],
  },
]
