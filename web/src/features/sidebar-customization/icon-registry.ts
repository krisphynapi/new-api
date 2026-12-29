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
import {
  Receipt,
  ShoppingBag,
  Store,
  Activity,
  AudioLines,
  Bell,
  Blocks,
  Box,
  ChartColumn,
  ChartPie,
  Clapperboard,
  ClipboardList,
  CreditCard,
  Database,
  FileText,
  Fingerprint,
  FlaskConical,
  FolderTree,
  Gauge,
  Globe,
  Handshake,
  HeartPulse,
  Home,
  Image as ImageIcon,
  Key,
  Layers,
  LifeBuoy,
  LayoutDashboard,
  ListChecks,
  ListTodo,
  Lock,
  Megaphone,
  MessageSquare,
  Microscope,
  Monitor,
  MonitorCog,
  Package,
  PlugZap,
  Radio,
  Rocket,
  Search,
  ServerCog,
  Settings,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Star,
  Terminal,
  Ticket,
  Trash2,
  Trophy,
  User,
  Users,
  Wallet,
  Wheat,
  Workflow,
  Wrench,
  Zap,
  type LucideIcon,
} from 'lucide-react'

/**
 * 侧边栏图标注册表（spec 182）。
 *
 * 侧边栏结构以「图标名称字符串」存在数据库里（管理员在设置页可自由选择），
 * 渲染时再从这张表映射回组件。好处：
 *   - 配置里不会出现组件引用，JSON 始终是可序列化的纯数据；
 *   - 新增图标只需在这里加一行，无需改动存储协议。
 * 未收录的名字会回落到默认图标，不会导致空白或崩溃。
 */
export const SIDEBAR_ICON_REGISTRY: Record<string, LucideIcon> = {
  activity: Activity,
  'audio-lines': AudioLines,
  bell: Bell,
  blocks: Blocks,
  box: Box,
  'chart-column': ChartColumn,
  'chart-pie': ChartPie,
  'shopping-bag': ShoppingBag,
  store: Store,
  receipt: Receipt,
  clapperboard: Clapperboard,
  clipboard: ClipboardList,
  creditcard: CreditCard,
  database: Database,
  file: FileText,
  fingerprint: Fingerprint,
  flask: FlaskConical,
  'folder-tree': FolderTree,
  gauge: Gauge,
  globe: Globe,
  heart: HeartPulse,
  handshake: Handshake,
  home: Home,
  image: ImageIcon,
  key: Key,
  layers: Layers,
  'life-buoy': LifeBuoy,
  dashboard: LayoutDashboard,
  list: ListTodo,
  'list-checks': ListChecks,
  lock: Lock,
  megaphone: Megaphone,
  message: MessageSquare,
  microscope: Microscope,
  monitor: Monitor,
  'monitor-cog': MonitorCog,
  package: Package,
  plug: PlugZap,
  radio: Radio,
  rocket: Rocket,
  search: Search,
  server: ServerCog,
  settings: Settings,
  shield: ShieldCheck,
  'shield-alert': ShieldAlert,
  sparkles: Sparkles,
  star: Star,
  terminal: Terminal,
  ticket: Ticket,
  trash: Trash2,
  trophy: Trophy,
  user: User,
  users: Users,
  wallet: Wallet,
  wheat: Wheat,
  workflow: Workflow,
  wrench: Wrench,
  zap: Zap,
}

/** 设置页图标选择器按此顺序展示（与分组大致对应，便于查找）。 */
export const SIDEBAR_ICON_CHOICES: Array<{
  name: string
  label: string
}> = [
  { name: 'image', label: 'Image' },
  { name: 'clapperboard', label: 'Video' },
  { name: 'audio-lines', label: 'Audio' },
  { name: 'flask', label: 'Playground' },
  { name: 'message', label: 'Chat' },
  { name: 'dashboard', label: 'Dashboard' },
  { name: 'chart-column', label: 'Analytics' },
  { name: 'chart-pie', label: 'Stats' },
  { name: 'key', label: 'API keys' },
  { name: 'file', label: 'Logs' },
  { name: 'clipboard', label: 'Audit' },
  { name: 'list', label: 'Tasks' },
  { name: 'list-checks', label: 'Questionnaires' },
  { name: 'handshake', label: 'Resource Match' },
  { name: 'box', label: 'Models' },
  { name: 'users', label: 'Users' },
  { name: 'user', label: 'Profile' },
  { name: 'shield', label: 'Security' },
  { name: 'shield-alert', label: 'Risk control' },
  { name: 'wheat', label: 'Rice' },
  { name: 'life-buoy', label: 'Support tickets' },
  { name: 'wallet', label: 'Wallet' },
  { name: 'creditcard', label: 'Billing' },
  { name: 'ticket', label: 'Redeem' },
  { name: 'shopping-bag', label: 'Commerce' },
  { name: 'store', label: 'Market' },
  { name: 'megaphone', label: 'Ads' },
  { name: 'monitor', label: 'Monitor' },
  { name: 'monitor-cog', label: 'Monitor admin' },
  { name: 'microscope', label: 'Benchmark' },
  { name: 'gauge', label: 'Metrics' },
  { name: 'trophy', label: 'Leaderboard' },
  { name: 'server', label: 'Server' },
  { name: 'settings', label: 'Settings' },
  { name: 'terminal', label: 'Plugins' },
  { name: 'plug', label: 'Plugins alt' },
  { name: 'workflow', label: 'Request processing' },
  { name: 'rocket', label: 'Performance' },
  { name: 'heart', label: 'Health' },
  { name: 'activity', label: 'Activity' },
  { name: 'radio', label: 'Channels' },
  { name: 'blocks', label: 'Blocks' },
  { name: 'layers', label: 'Layers' },
  { name: 'package', label: 'Package' },
  { name: 'database', label: 'Database' },
  { name: 'folder-tree', label: 'Folders' },
  { name: 'globe', label: 'Website' },
  { name: 'lock', label: 'Lock' },
  { name: 'bell', label: 'Notifications' },
  { name: 'search', label: 'Search' },
  { name: 'home', label: 'Home' },
  { name: 'sparkles', label: 'Sparkles' },
  { name: 'star', label: 'Star' },
  { name: 'wrench', label: 'Tools' },
  { name: 'zap', label: 'Fast' },
  { name: 'trash', label: 'Trash' },
]

/** 默认图标：配置里没有图标或图标名未收录时使用。 */
export const SIDEBAR_DEFAULT_ICON: LucideIcon = Blocks

/** 按名称解析图标；未知名称回落默认图标，保证渲染不中断。 */
export function resolveSidebarIcon(name?: string): LucideIcon {
  if (!name) return SIDEBAR_DEFAULT_ICON
  return SIDEBAR_ICON_REGISTRY[name] ?? SIDEBAR_DEFAULT_ICON
}
