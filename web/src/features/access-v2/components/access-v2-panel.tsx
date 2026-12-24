import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
/*
 * access_v2 统一访问控制控制台
 *
 * 一个页面、卡片化、Tab 分区，所有设置都在这里：
 *   - 总闸（强制 shadow / 允许 enforce）
 *   - 封禁用户管理（启用/停用，走唯一入口，对称恢复令牌与会话）
 *   - 封禁 IP（只读历史清单，不再作为准入闸门）
 *   - 检测规则（默认全 shadow，逐规则 promote/demote）
 *   - 令牌名模板刷号（t_ / Germany* / 纯数字等自动归纳）
 *   - 审计流水（每次决策可回溯）
 *
 * 所有面向用户的文案走 i18next；日期/数字按 toIntlLocale 转换后的 locale 格式化。
 * 各 Tab 内容拆成独立子组件并用 early return 处理状态，避免嵌套三元。
 * 所有写操作都要求管理员；默认总闸关闭时**不会**产生任何封禁。
 */
import {
  Activity,
  Check,
  ChevronDown,
  CircleHelp,
  Fingerprint,
  History,
  KeyRound,
  Lock,
  RefreshCw,
  Search,
  Settings2,
  Shield,
  ShieldAlert,
  ShieldCheck,
  ShieldOff,
  SlidersHorizontal,
  Unlock,
  Users,
} from 'lucide-react'
import {
  Fragment,
  useCallback,
  useDeferredValue,
  useMemo,
  useState,
} from 'react'
import { useTranslation } from 'react-i18next'
import {
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip as RechartsTooltip,
  XAxis,
} from 'recharts'
import { toast } from 'sonner'

import { CollapsibleCard } from '@/components/collapsible-card'
import { ConfirmDialog } from '@/components/confirm-dialog'
import { DataTablePagination, useDataTable } from '@/components/data-table'
import { EmptyState } from '@/components/empty-state'
import { ErrorState } from '@/components/error-state'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import {
  HoverCard,
  HoverCardContent,
  HoverCardTrigger,
} from '@/components/ui/hover-card'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Progress } from '@/components/ui/progress'
import { Separator } from '@/components/ui/separator'
import { Skeleton } from '@/components/ui/skeleton'
import { Switch } from '@/components/ui/switch'
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from '@/components/ui/tooltip'
import { toIntlLocale } from '@/i18n/languages'
import { hasPermission } from '@/lib/admin-permissions'
import { api } from '@/lib/api'
import { formatQuotaWithCurrency } from '@/lib/currency'
import { formatNumber } from '@/lib/format'
import { handleServerError } from '@/lib/handle-server-error'
import { requireServerSuccess } from '@/lib/server-error-message'
import { cn } from '@/lib/utils'
import { useAuthStore } from '@/stores/auth-store'

// ── 类型 ──
type Gate = {
  enforce: boolean
  mode: string
  note: string
  description: string
}
type AccountRow = {
  id: number
  username: string
  status: number
  enabled: boolean
  reason: string
  role: number
}
type RuleRow = {
  id: string
  version: string
  label: string
  mode: 'shadow' | 'enforce'
  min_signals: number
  min_score: number
  max_action: string
  enabled: boolean
}
/** 令牌检索结果的一行；后端不返回 key 本体。 */
type TokenRow = {
  id: number
  user_id: number
  username: string
  display_name: string
  name: string
  status: number
  remain_quota: number
  unlimited_quota: boolean
  used_quota: number
  created_time: number
  accessed_time: number
}
type ClusterRow = {
  kind: string
  pattern: string
  count: number
  users: number
  first_at: number
  last_at: number
  sample_user_ids?: number[]
}
type TokenPatternPage = {
  items: TokenRow[]
  total: number
  page: number
  page_size: number
}
type AuditRow = {
  id: number
  user_id: number
  actor_id: number
  decision_id: string
  action: string
  reason: string
  source: string
  rule_id: string
  version: number
  created_at: number
}
// 按模板批量处置的回执（dry_run 只回计数，不落库）。
type PatternBatchResult = {
  matched_tokens: number
  matched_users: number
  protected_users: number
  affected_tokens: number
  affected_users: number
  skipped_protected: number
  skipped_admin: number
  skipped_self: number
  skipped_deleted: number
  skipped_already: number
}

const QUERY_KEYS = {
  gate: ['access-v2', 'gate'],
  accounts: ['access-v2', 'accounts'],
  rules: ['access-v2', 'rules'],
  clusters: ['access-v2', 'clusters'],
  tokens: ['access-v2', 'tokens'],
  audit: ['access-v2', 'audit'],
} as const

function useJson<T>(key: readonly unknown[], url: string, enabled = true) {
  return useQuery<T>({
    queryKey: key,
    queryFn: async () => {
      const res = await api.get(url)
      return requireServerSuccess((res.data ?? {}) as T)
    },
    enabled,
    refetchOnWindowFocus: false,
  })
}

/** 界面语言码（zhCN / zhTW）转 Intl 合法 locale，供日期/数字格式化使用。 */
// 后端返回的枚举值是内部标识符，统一映射成可读的静态 i18n key。
const ENUM_LABEL_KEYS: Record<string, string> = {
  shadow: 'Shadow (observe only)',
  enforce: 'Enforce ready',
  challenge: 'Challenge',
  allow: 'Allow',
  disable: 'Disable',
  enable: 'Enable',
  separated_prefix: 'Separated prefix',
  alpha_numeric: 'Letters with digits',
  pure_numeric: 'Pure numeric',
  random_bucket: 'Random bucket',
  single_char: 'Single character',
  access_v2_panel: 'Manually disabled in console',
  user_manage: 'User management action',
  access_v2_gate: 'Master switch change',
  access_v2_rule: 'Detection rule change',
  risk_v2: 'Detection decision',
  manual: 'Manual action',
}

function enumLabel(t: (key: string) => string, value: string): string {
  const key = ENUM_LABEL_KEYS[value]
  return key ? t(key) : value
}

function useIntlLocale(): string | undefined {
  const { i18n } = useTranslation()
  return toIntlLocale(i18n.resolvedLanguage || i18n.language)
}

function formatTimestamp(seconds: number, locale?: string): string {
  if (!seconds) return '-'
  return new Date(seconds * 1000).toLocaleString(locale)
}

/** 单个区块的加载失败态：复用项目共享 ErrorState，可就地重试。 */
function QueryError({ onRetry }: { onRetry: () => void }) {
  const { t } = useTranslation()
  return (
    <ErrorState
      className='min-h-40'
      title={t('Failed to load access control data')}
      description={t('Check the network or your permissions, then retry.')}
      onRetry={onRetry}
    />
  )
}

// ── 通用小部件 ──

/** 手机端默认收起：长段说明不再占 4~5 行把内容往下推。 */

function StatCard({
  icon: Icon,
  label,
  value,
  hint,
  tone = 'default',
}: {
  icon: typeof Shield
  label: string
  value: string | number
  hint?: string
  tone?: 'default' | 'warn' | 'danger' | 'ok'
}) {
  return (
    <Card className='gap-2 py-3'>
      <CardContent className='flex items-start gap-3 px-4'>
        <div
          className={cn(
            'rounded-lg p-2',
            tone === 'danger' && 'bg-destructive/10 text-destructive',
            tone === 'warn' && 'bg-amber-500/10 text-amber-600',
            tone === 'ok' && 'bg-emerald-500/10 text-emerald-600',
            tone === 'default' && 'bg-muted text-muted-foreground'
          )}
        >
          <Icon className='size-4' />
        </div>
        <div className='min-w-0 flex-1'>
          <div className='text-muted-foreground truncate text-xs'>{label}</div>
          <div className='text-xl font-semibold tabular-nums'>{value}</div>
          {hint ? (
            <div className='text-muted-foreground mt-0.5 truncate text-[11px]'>
              {hint}
            </div>
          ) : null}
        </div>
      </CardContent>
    </Card>
  )
}

function ModeBadge({ enforce }: { enforce: boolean }) {
  const { t } = useTranslation()
  return (
    <Badge variant={enforce ? 'destructive' : 'secondary'} className='gap-1'>
      {enforce ? (
        <ShieldAlert className='size-3' />
      ) : (
        <ShieldCheck className='size-3' />
      )}
      {enforce ? t('Enforce ready') : t('Shadow (observe only)')}
    </Badge>
  )
}

function SectionHint({ children }: { children: React.ReactNode }) {
  const { t } = useTranslation()
  return (
    <HoverCard>
      <HoverCardTrigger>
        <button
          type='button'
          aria-label={t('More information')}
          className='text-muted-foreground inline-flex'
        >
          <CircleHelp className='size-3.5' />
        </button>
      </HoverCardTrigger>
      <HoverCardContent className='w-80 text-xs'>{children}</HoverCardContent>
    </HoverCard>
  )
}

// ── 主面板 ──
export function AccessV2Panel() {
  const { t } = useTranslation()
  const qc = useQueryClient()
  const currentUser = useAuthStore((state) => state.auth.user)
  const canReadRisk = hasPermission(currentUser, 'risk', 'read')
  const gate = useJson<{ success: boolean; data: Gate }>(
    QUERY_KEYS.gate,
    '/api/account-access/gate'
  )
  const rulesQ = useJson<{
    success: boolean
    data: {
      default_mode: string
      master_gate: boolean
      rules: RuleRow[]
      shadow_report: unknown[]
    }
  }>(QUERY_KEYS.rules, '/api/account-access/rules')

  const [gateNote, setGateNote] = useState('')
  const [gateDialog, setGateDialog] = useState(false)
  // 目标值必须与用户点击时的意图绑定，不能从当前 gate 缓存反推（TOCTOU）。
  const [pendingEnforce, setPendingEnforce] = useState(false)
  const [tab, setTab] = useState('overview')

  const setGate = useMutation({
    mutationFn: async (enforce: boolean) => {
      await api.put('/api/account-access/gate', { enforce, note: gateNote })
    },
    onSuccess: async () => {
      toast.success(t('Master switch updated'))
      setGateDialog(false)
      await qc.invalidateQueries({ queryKey: QUERY_KEYS.gate })
      await qc.invalidateQueries({ queryKey: QUERY_KEYS.rules })
      await qc.invalidateQueries({ queryKey: QUERY_KEYS.audit })
      await qc.invalidateQueries({ queryKey: ['user-ban-reasons'] })
    },
    onError: (error) =>
      handleServerError(error, t('Failed to update master switch')),
  })

  const refreshAll = useCallback(() => {
    // 只发起失效，不弹「刷新成功」：失败的重试可能仍停在错误态，
    // 弹成功提示会误导。各 Tab 自己的 isError / isLoading 负责呈现真实结果。
    void Promise.all([
      ...Object.values(QUERY_KEYS).map((k) =>
        qc.invalidateQueries({ queryKey: k })
      ),
      qc.invalidateQueries({ queryKey: ['user-ban-reasons'] }),
    ])
  }, [qc])

  const g = gate.data?.data
  const enforce = g?.enforce ?? false

  return (
    <div className='flex flex-col gap-4'>
      {/* 顶部：总闸卡片 */}
      <Card className='border-primary/20 bg-primary/[0.02]'>
        <CardHeader className='pb-3'>
          <div className='flex flex-wrap items-start justify-between gap-3'>
            <div className='flex items-start gap-3'>
              <div className='bg-primary/10 text-primary rounded-xl p-2.5'>
                <Shield className='size-5' />
              </div>
              <div>
                <CardTitle className='flex items-center gap-2 text-base'>
                  {t('Access control console')}
                  <SectionHint>
                    {t(
                      'Detection only produces signals. Ban and unban go through a single entry point that updates the account, tokens, sessions and audit in one transaction.'
                    )}
                  </SectionHint>
                </CardTitle>
                <CardDescription className='mt-1'>
                  {t(
                    'When the master switch is off, every rule is forced to shadow: observe only, no bans, no IP blocking, no account state changes.'
                  )}
                </CardDescription>
              </div>
            </div>
            <div className='flex items-center gap-2'>
              <ModeBadge enforce={enforce} />
              <Button variant='outline' size='sm' onClick={refreshAll}>
                <RefreshCw className='size-3.5' />
                {t('Refresh')}
              </Button>
            </div>
          </div>
        </CardHeader>
        <CardContent className='grid gap-3 sm:grid-cols-2 lg:grid-cols-3'>
          <div className='border-border bg-background flex items-center justify-between rounded-lg border p-3'>
            <div className='space-y-0.5'>
              <Label className='flex items-center gap-1.5 text-xs'>
                <Lock className='size-3.5' />
                {t('Master switch')}
                <SectionHint>
                  {t(
                    'Rules can produce enforce decisions only when this is on; even then each rule must be promoted individually.'
                  )}
                </SectionHint>
              </Label>
              <div className='text-muted-foreground text-[11px]'>
                {g?.note || t('No note set')}
              </div>
            </div>
            <Switch
              checked={enforce}
              onCheckedChange={(v) => {
                setPendingEnforce(v)
                setGateNote(
                  v
                    ? t('Admin enabled the master switch in the console')
                    : t('Admin disabled the master switch in the console')
                )
                setGateDialog(true)
              }}
              disabled={
                gate.isLoading ||
                gate.isError ||
                rulesQ.isLoading ||
                setGate.isPending
              }
            />
          </div>
          <SummaryCards />
        </CardContent>
        {gate.isError ? (
          <QueryError onRetry={() => void gate.refetch()} />
        ) : null}
      </Card>

      {/* 手机端：二级 Tab 单行横滑，不再折成两行导致选中态错位 */}
      <Tabs value={tab} onValueChange={setTab}>
        <div className='-mx-3 px-3 sm:mx-0 sm:px-0'>
          <TabsList className='bg-muted/50 flex h-9 w-full [scrollbar-width:none] flex-nowrap justify-start gap-1 overflow-x-auto rounded-lg p-1 [&::-webkit-scrollbar]:hidden'>
            <TabsTrigger
              className='shrink-0 px-3 text-xs whitespace-nowrap'
              value='overview'
            >
              <Activity className='size-3.5' />
              {t('Overview')}
            </TabsTrigger>
            <TabsTrigger
              className='shrink-0 px-3 text-xs whitespace-nowrap'
              value='accounts'
            >
              <Users className='size-3.5' />
              {t('Banned users')}
            </TabsTrigger>
            <TabsTrigger
              className='shrink-0 px-3 text-xs whitespace-nowrap'
              value='rules'
            >
              <SlidersHorizontal className='size-3.5' />
              {t('Detection rules')}
            </TabsTrigger>
            {canReadRisk ? (
              <TabsTrigger
                className='shrink-0 px-3 text-xs whitespace-nowrap'
                value='tokens'
              >
                <KeyRound className='size-3.5' />
                {t('Token name farming')}
              </TabsTrigger>
            ) : null}
            <TabsTrigger
              className='shrink-0 px-3 text-xs whitespace-nowrap'
              value='audit'
            >
              <History className='size-3.5' />
              {t('Audit log')}
            </TabsTrigger>
          </TabsList>
        </div>

        <TabsContent value='overview' className='mt-3'>
          <OverviewTab />
        </TabsContent>
        <TabsContent value='accounts' className='mt-3'>
          <AccountsCard />
        </TabsContent>
        <TabsContent value='rules' className='mt-3'>
          <RulesCard />
        </TabsContent>
        {canReadRisk ? (
          <TabsContent value='tokens' className='mt-3'>
            <TokenPatternsCard />
          </TabsContent>
        ) : null}
        <TabsContent value='audit' className='mt-3'>
          <AuditCard />
        </TabsContent>
      </Tabs>

      {/* 总闸确认弹窗：复用项目共享 ConfirmDialog */}
      <ConfirmDialog
        open={gateDialog}
        onOpenChange={setGateDialog}
        title={t('Confirm master switch change')}
        desc={
          pendingEnforce
            ? t(
                'Turning the master switch on allows promoted rules to produce decisions. The default ceiling stays challenge and no account is banned automatically. This setting is in-memory and resets on restart.'
              )
            : t(
                'Turning the master switch off forces every rule back to shadow (observe only).'
              )
        }
        destructive={pendingEnforce}
        isLoading={setGate.isPending}
        handleConfirm={() => setGate.mutate(pendingEnforce)}
        confirmText={
          <>
            <Check className='size-3.5' />
            {t('Confirm')}
          </>
        }
      >
        <div className='space-y-2'>
          <Label className='text-xs'>{t('Note (written to audit)')}</Label>
          <Input
            value={gateNote}
            onChange={(e) => setGateNote(e.target.value)}
            placeholder={t(
              'e.g. enable for a small group after two weeks of observation'
            )}
          />
        </div>
      </ConfirmDialog>
    </div>
  )
}

// ── 顶部 3 张统计卡 ──
function SummaryCards() {
  const { t } = useTranslation()
  const intlLocale = useIntlLocale()
  const currentUser = useAuthStore((state) => state.auth.user)
  const canReadRisk = hasPermission(currentUser, 'risk', 'read')
  const rulesQ = useJson<{ success: boolean; data: { rules: RuleRow[] } }>(
    QUERY_KEYS.rules,
    '/api/account-access/rules'
  )
  const clustersQ = useJson<{
    success: boolean
    data: { clusters: ClusterRow[] }
  }>(QUERY_KEYS.clusters, '/api/account-access/token-patterns', canReadRisk)
  const rules = useMemo(
    () => rulesQ.data?.data?.rules ?? [],
    [rulesQ.data?.data?.rules]
  )
  const clusters = useMemo(
    () => clustersQ.data?.data?.clusters ?? [],
    [clustersQ.data?.data?.clusters]
  )
  const shadowRules = rules.filter((r) => r.mode === 'shadow').length

  return (
    <>
      <StatCard
        icon={Settings2}
        label={t('Total rules')}
        value={formatNumber(rules.length, intlLocale)}
        hint={t('{{count}} rules in shadow', { count: shadowRules })}
      />
      <StatCard
        icon={Fingerprint}
        label={t('Suspicious token name patterns')}
        value={formatNumber(clusters.length, intlLocale)}
        hint={t(
          'Patterns such as t_ / Germany* / pure numeric are inferred automatically'
        )}
        tone={clusters.length > 0 ? 'warn' : 'ok'}
      />
    </>
  )
}

// ── 概览 Tab ──
function OverviewTab() {
  const { t } = useTranslation()
  const intlLocale = useIntlLocale()
  const currentUser = useAuthStore((state) => state.auth.user)
  const canReadRisk = hasPermission(currentUser, 'risk', 'read')
  const [selectedPattern, setSelectedPattern] = useState<{
    kind: string
    pattern: string
  } | null>(null)
  const rulesQ = useJson<{ success: boolean; data: { rules: RuleRow[] } }>(
    QUERY_KEYS.rules,
    '/api/account-access/rules'
  )
  const clustersQ = useJson<{
    success: boolean
    data: { clusters: ClusterRow[] }
  }>(QUERY_KEYS.clusters, '/api/account-access/token-patterns', canReadRisk)
  const rules = useMemo(
    () => rulesQ.data?.data?.rules ?? [],
    [rulesQ.data?.data?.rules]
  )
  const clusters = useMemo(
    () => clustersQ.data?.data?.clusters ?? [],
    [clustersQ.data?.data?.clusters]
  )
  const topClusters = clusters.slice(0, 10)
  const selectedCluster = selectedPattern
    ? topClusters.find(
        (cluster) =>
          cluster.kind === selectedPattern.kind &&
          cluster.pattern === selectedPattern.pattern
      )
    : undefined
  const shadowRules = rules.filter((r) => r.mode === 'shadow').length
  const coverage = rules.length
    ? Math.round((shadowRules / rules.length) * 100)
    : 100

  return (
    <div className='grid gap-3 lg:grid-cols-2'>
      {canReadRisk ? (
        <Card>
          <CardHeader className='pb-2'>
            <CardTitle className='text-sm'>
              {t('Token name pattern distribution (Top 10)')}
            </CardTitle>
            <CardDescription className='text-xs'>
              {t(
                'Only counts recently observed names in this process; shadow by default, no action taken'
              )}
            </CardDescription>
          </CardHeader>
          <CardContent className='space-y-3'>
            <div className='h-40'>
              <OverviewChart
                clusters={clusters}
                isError={clustersQ.isError}
                onRetry={() => void clustersQ.refetch()}
              />
            </div>
            <Separator />
            {topClusters.length > 0 ? (
              <div className='space-y-2'>
                <div className='text-muted-foreground text-xs'>
                  {t('Select a Top 10 pattern to view matching tokens')}
                </div>
                <div className='flex flex-wrap gap-1.5'>
                  {topClusters.map((cluster) => {
                    const isSelected =
                      selectedPattern?.kind === cluster.kind &&
                      selectedPattern.pattern === cluster.pattern
                    return (
                      <Button
                        key={`${cluster.kind}:${cluster.pattern}`}
                        type='button'
                        variant={isSelected ? 'secondary' : 'outline'}
                        size='sm'
                        className='h-7 max-w-full gap-1.5 text-xs'
                        aria-pressed={isSelected}
                        onClick={() =>
                          setSelectedPattern({
                            kind: cluster.kind,
                            pattern: cluster.pattern,
                          })
                        }
                      >
                        <span className='max-w-40 truncate font-mono'>
                          {cluster.pattern}
                        </span>
                        <span className='text-muted-foreground tabular-nums'>
                          {formatNumber(cluster.count, intlLocale)}
                        </span>
                      </Button>
                    )
                  })}
                </div>
                {selectedCluster ? (
                  <TokenPatternDetails
                    key={`${selectedCluster.kind}:${selectedCluster.pattern}`}
                    cluster={selectedCluster}
                    intlLocale={intlLocale}
                  />
                ) : null}
              </div>
            ) : null}
            <Separator />
            <PatternBulkActions clusters={clusters} />
          </CardContent>
        </Card>
      ) : null}
      <Card>
        <CardHeader className='pb-2'>
          <CardTitle className='text-sm'>{t('Rule health')}</CardTitle>
          <CardDescription className='text-xs'>
            {t('Higher shadow coverage is safer')}
          </CardDescription>
        </CardHeader>
        <CardContent className='space-y-3'>
          <div className='flex items-center justify-between text-xs'>
            <span>{t('Shadow coverage')}</span>
            <span className='font-medium'>{`${coverage}%`}</span>
          </div>
          <Progress value={coverage} />
          <Separator />
          <div className='space-y-2'>
            {rules.slice(0, 5).map((r) => (
              <div
                key={r.id}
                className='flex items-center justify-between gap-2 text-xs'
              >
                <span className='truncate'>{t(r.label)}</span>
                <div className='flex shrink-0 items-center gap-1.5'>
                  <Badge variant='outline' className='text-[10px]'>
                    {t('{{count}} signals', { count: r.min_signals })}
                  </Badge>
                  <Badge
                    variant={r.mode === 'shadow' ? 'secondary' : 'destructive'}
                    className='text-[10px]'
                  >
                    {enumLabel(t, r.mode)}
                  </Badge>
                </div>
              </div>
            ))}
          </div>
        </CardContent>
      </Card>
    </div>
  )
}

function OverviewChart({
  clusters,
  isError,
  onRetry,
}: {
  clusters: ClusterRow[]
  isError: boolean
  onRetry: () => void
}) {
  const { t } = useTranslation()
  if (isError) return <QueryError onRetry={onRetry} />
  if (clusters.length === 0) {
    return (
      <EmptyState className='min-h-48' title={t('No suspicious patterns')} />
    )
  }
  const chartData = clusters.slice(0, 10).map((c) => ({
    name: c.pattern.length > 12 ? `${c.pattern.slice(0, 12)}…` : c.pattern,
    count: c.count,
    users: c.users,
  }))
  return (
    <ResponsiveContainer width='100%' height='100%'>
      <BarChart data={chartData}>
        <CartesianGrid strokeDasharray='3 3' vertical={false} />
        <XAxis dataKey='name' tick={{ fontSize: 10 }} />
        <RechartsTooltip />
        <Bar dataKey='count' fill='hsl(var(--primary))' radius={[4, 4, 0, 0]} />
      </BarChart>
    </ResponsiveContainer>
  )
}

// ── 按模板批量处置（全部吊销 / 全部封禁）──
function PatternBulkActions({ clusters }: { clusters: ClusterRow[] }) {
  const { t } = useTranslation()
  const qc = useQueryClient()
  const intlLocale = useIntlLocale()
  const currentUser = useAuthStore((state) => state.auth.user)
  const canWriteRisk =
    hasPermission(currentUser, 'risk', 'write') &&
    hasPermission(currentUser, 'risk_ban', 'ban')
  const [target, setTarget] = useState<{
    pattern: string
    kind: string
    action: 'revoke' | 'ban'
  } | null>(null)
  const [reason, setReason] = useState('')
  const [preview, setPreview] = useState<PatternBatchResult | null>(null)
  const [previewLoading, setPreviewLoading] = useState(false)
  const [previewError, setPreviewError] = useState(false)

  const batch = useMutation({
    mutationFn: async (payload: {
      pattern: string
      kind: string
      action: string
      reason: string
      dry_run: boolean
    }) => {
      const res = await api.post(
        '/api/account-access/token-patterns/action',
        payload
      )
      return (res.data?.data ?? null) as PatternBatchResult | null
    },
    onError: (error) => handleServerError(error, t('Operation failed')),
  })

  const openDialog = async (cluster: ClusterRow, action: 'revoke' | 'ban') => {
    setTarget({ pattern: cluster.pattern, kind: cluster.kind, action })
    setReason('')
    setPreview(null)
    setPreviewError(false)
    setPreviewLoading(true)
    try {
      const r = await batch.mutateAsync({
        pattern: cluster.pattern,
        kind: cluster.kind,
        action,
        reason: '',
        dry_run: true,
      })
      setPreview(r)
    } catch {
      setPreview(null)
      setPreviewError(true)
    } finally {
      setPreviewLoading(false)
    }
  }

  const confirm = async () => {
    if (!target) return
    const r = await batch.mutateAsync({
      pattern: target.pattern,
      kind: target.kind,
      action: target.action,
      reason,
      dry_run: false,
    })
    setTarget(null)
    void qc.invalidateQueries({ queryKey: QUERY_KEYS.clusters })
    void qc.invalidateQueries({ queryKey: QUERY_KEYS.tokens })
    if (r?.affected_users) {
      void qc.invalidateQueries({ queryKey: ['users'] })
      void qc.invalidateQueries({ queryKey: ['user-ban-reasons'] })
    }
    void qc.invalidateQueries({ queryKey: QUERY_KEYS.accounts })
    void qc.invalidateQueries({ queryKey: QUERY_KEYS.audit })
    toast.success(
      t('Last batch: {{tokens}} tokens, {{users}} accounts', {
        tokens: formatNumber(r?.affected_tokens ?? 0, intlLocale),
        users: formatNumber(r?.affected_users ?? 0, intlLocale),
      })
    )
  }

  let confirmDescription = ''
  if (previewLoading) {
    confirmDescription = t('Counting affected objects...')
  } else if (previewError) {
    confirmDescription = t(
      'Could not count affected objects. Close this dialog and retry before confirming.'
    )
  } else if (target?.action === 'ban') {
    confirmDescription = t(
      'This disables {{users}} accounts ({{tokens}} tokens matched). Protected accounts and admins are skipped automatically.',
      {
        users: formatNumber(preview?.matched_users ?? 0, intlLocale),
        tokens: formatNumber(preview?.matched_tokens ?? 0, intlLocale),
      }
    )
  } else {
    confirmDescription = t(
      'This disables {{tokens}} tokens ({{users}} accounts involved). Protected accounts are skipped automatically.',
      {
        tokens: formatNumber(preview?.matched_tokens ?? 0, intlLocale),
        users: formatNumber(preview?.matched_users ?? 0, intlLocale),
      }
    )
  }

  if (!canWriteRisk || clusters.length === 0) return null

  return (
    <div className='space-y-2'>
      <div className='text-muted-foreground text-xs font-medium'>
        {t('Bulk actions')} — {t('Disable every token or account in a pattern')}
      </div>
      <div className='space-y-1.5'>
        {clusters.slice(0, 5).map((c) => (
          <div
            className='flex items-center justify-between gap-2 rounded-md border px-2 py-1.5'
            key={`${c.kind}:${c.pattern}`}
          >
            <span
              className='min-w-0 flex-1 truncate font-mono text-[11px]'
              title={c.pattern}
            >
              {c.pattern}
            </span>
            <span className='text-muted-foreground shrink-0 text-[11px] tabular-nums'>
              {formatNumber(c.count, intlLocale)} /{' '}
              {formatNumber(c.users, intlLocale)}
            </span>
            <div className='flex shrink-0 items-center gap-1'>
              <Button
                className='h-7 px-2 text-[11px]'
                onClick={() => void openDialog(c, 'revoke')}
                size='sm'
                variant='outline'
              >
                <ShieldOff className='size-3' />
                {t('Revoke all')}
              </Button>
              <Button
                className='h-7 px-2 text-[11px]'
                onClick={() => void openDialog(c, 'ban')}
                size='sm'
                variant='destructive'
              >
                <ShieldAlert className='size-3' />
                {t('Ban all')}
              </Button>
            </div>
          </div>
        ))}
      </div>

      <ConfirmDialog
        destructive={target?.action === 'ban'}
        desc={confirmDescription}
        handleConfirm={() => void confirm()}
        isLoading={batch.isPending}
        onOpenChange={(o) => {
          if (!o) setTarget(null)
        }}
        open={target !== null}
        title={
          target?.action === 'ban'
            ? t('Ban every account in this pattern?')
            : t('Revoke every token in this pattern?')
        }
        disabled={
          previewLoading ||
          batch.isPending ||
          previewError ||
          preview === null ||
          preview.matched_tokens === 0
        }
        confirmText={
          <>
            <Check className='size-3.5' />
            {target?.action === 'ban' ? t('Ban all') : t('Revoke all')}
          </>
        }
      >
        <div className='space-y-2'>
          <div className='font-mono text-xs'>{target?.pattern}</div>
          <Label className='text-xs'>{t('Note (written to audit)')}</Label>
          <Input
            onChange={(e) => setReason(e.target.value)}
            placeholder={t('e.g. batch revoke after pattern review')}
            value={reason}
          />
        </div>
      </ConfirmDialog>
    </div>
  )
}

// ── 封禁用户卡片 ──
function AccountsCard() {
  const { t } = useTranslation()
  const qc = useQueryClient()
  const intlLocale = useIntlLocale()
  const [filter, setFilter] = useState<'all' | 'disabled' | 'enabled'>(
    'disabled'
  )
  const [search, setSearch] = useState('')
  const [page, setPage] = useState(1)
  // 用 useMemo 稳定对象引用，避免 useDeferredValue 每次渲染都判定为「新值」。
  const queryInput = useMemo(() => ({ search, page }), [search, page])
  const deferredQuery = useDeferredValue(queryInput)
  const deferredSearch = deferredQuery.search
  const deferredPage = deferredQuery.page
  const [confirm, setConfirm] = useState<{
    row: AccountRow
    enable: boolean
  } | null>(null)
  const [reason, setReason] = useState('')
  const PAGE_SIZE = 50

  const filterLabels = {
    disabled: t('Disabled only'),
    enabled: t('Enabled only'),
    all: t('All'),
  } as const

  // 搜索走服务端 keyword，分页走 page/size；否则 5000 个账号里
  // 客户端只能看到最新 50 行，搜索一个旧账号永远显示「无匹配」。
  const accountsQ = useQuery<{
    success: boolean
    data: AccountRow[]
    total: number
    page: number
    size: number
  }>({
    queryKey: [...QUERY_KEYS.accounts, filter, deferredSearch, deferredPage],
    queryFn: async () => {
      const res = await api.get('/api/account-access/accounts', {
        params: {
          status: filter,
          page: deferredPage,
          size: PAGE_SIZE,
          keyword: deferredSearch || undefined,
        },
      })
      return requireServerSuccess(
        res.data as {
          success: boolean
          data: AccountRow[]
          total: number
          page: number
          size: number
        }
      )
    },
    // 切页时不保留上一页数据，否则「页码=2 但表格还是第 1 页」会误操作账号。
    placeholderData: (previous) => (page === 1 ? previous : undefined),
  })
  const rows = accountsQ.data?.data ?? []
  const totalPages = Math.max(
    1,
    Math.ceil((accountsQ.data?.total ?? 0) / PAGE_SIZE)
  )

  const mutate = useMutation({
    mutationFn: async (v: { id: number; enable: boolean; reason: string }) => {
      await api.post('/api/account-access/accounts', v)
    },
    onSuccess: async (_d, v) => {
      toast.success(
        v.enable
          ? t(
              'Unbanned (account and tokens restored; sign-in is required again)'
            )
          : t('Account disabled')
      )
      setConfirm(null)
      void qc.invalidateQueries({ queryKey: ['users'] })
      await qc.invalidateQueries({ queryKey: QUERY_KEYS.accounts })
      await qc.invalidateQueries({ queryKey: QUERY_KEYS.audit })
      await qc.invalidateQueries({ queryKey: ['user-ban-reasons'] })
    },
    onError: (error) => handleServerError(error, t('Operation failed')),
  })

  return (
    <CollapsibleCard
      title={t('Account access management')}
      description={t(
        'Every disable and enable goes through a single entry point: one transaction updates the account, tokens, sessions and audit log.'
      )}
      defaultOpen
    >
      <div className='mb-3 flex flex-wrap items-center gap-2'>
        <DropdownMenu>
          <DropdownMenuTrigger>
            <Button variant='outline' size='sm'>
              {filterLabels[filter]}
              <ChevronDown className='size-3.5' />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent>
            {(['disabled', 'enabled', 'all'] as const).map((v) => (
              <DropdownMenuItem
                key={v}
                onClick={() => {
                  setFilter(v)
                  setPage(1)
                }}
              >
                {filterLabels[v]}
              </DropdownMenuItem>
            ))}
          </DropdownMenuContent>
        </DropdownMenu>
        <div className='relative min-w-48 flex-1'>
          <Search className='text-muted-foreground absolute top-1/2 left-2 size-3.5 -translate-y-1/2' />
          <Input
            className='h-8 pl-7 text-xs'
            placeholder={t('Search username…')}
            value={search}
            onChange={(e) => {
              setSearch(e.target.value)
              setPage(1)
            }}
          />
        </div>
        <Button
          variant='outline'
          size='sm'
          onClick={() => void accountsQ.refetch()}
        >
          <RefreshCw className='size-3.5' />
          {t('Refresh')}
        </Button>
        <Badge variant='outline' className='text-xs'>
          {t('Total {{count}}', { count: accountsQ.data?.total ?? 0 })}
        </Badge>
        {totalPages > 1 ? (
          <div className='flex w-full items-center justify-end gap-2 pt-1'>
            <Button
              variant='outline'
              size='sm'
              className='h-7 text-xs'
              disabled={page <= 1}
              onClick={() => setPage((p) => Math.max(1, p - 1))}
            >
              {t('Previous')}
            </Button>
            <span className='text-muted-foreground text-xs tabular-nums'>
              {page} / {totalPages}
            </span>
            <Button
              variant='outline'
              size='sm'
              className='h-7 text-xs'
              disabled={page >= totalPages}
              onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
            >
              {t('Next')}
            </Button>
          </div>
        ) : null}
      </div>

      <AccountsTable
        rows={rows}
        isError={accountsQ.isError}
        isLoading={accountsQ.isLoading}
        actionsDisabled={
          accountsQ.isPlaceholderData ||
          page !== deferredPage ||
          search !== deferredSearch ||
          mutate.isPending
        }
        onRetry={() => void accountsQ.refetch()}
        onAction={(row, enable) => {
          setReason(enable ? '' : t('Manually disabled in console'))
          setConfirm({ row, enable })
        }}
        intlLocale={intlLocale}
      />

      <ConfirmDialog
        open={Boolean(confirm)}
        onOpenChange={(v) => !v && setConfirm(null)}
        title={confirm?.enable ? t('Confirm unban') : t('Confirm disable')}
        desc={
          confirm?.enable
            ? t(
                'This restores the account status and tokens, writes an audit entry, and requires a fresh sign-in. Revoked sessions are not restored.'
              )
            : t(
                'This disables the account, tokens and sessions together. The legacy "status looks normal but login fails" state cannot happen again.'
              )
        }
        destructive={!confirm?.enable}
        isLoading={mutate.isPending}
        handleConfirm={() =>
          confirm &&
          mutate.mutate({ id: confirm.row.id, enable: confirm.enable, reason })
        }
        confirmText={t('Confirm')}
      >
        {!confirm?.enable ? (
          <div className='space-y-2'>
            <Label className='text-xs'>{t('Reason')}</Label>
            <Input value={reason} onChange={(e) => setReason(e.target.value)} />
          </div>
        ) : null}
      </ConfirmDialog>
    </CollapsibleCard>
  )
}

function AccountsTable({
  rows,
  isError,
  isLoading,
  onRetry,
  onAction,
  intlLocale,
  actionsDisabled = false,
}: {
  rows: AccountRow[]
  isError: boolean
  isLoading: boolean
  onRetry: () => void
  onAction: (row: AccountRow, enable: boolean) => void
  intlLocale?: string
  actionsDisabled?: boolean
}) {
  const { t } = useTranslation()
  if (isError) return <QueryError onRetry={onRetry} />
  if (isLoading) return <Skeleton className='h-48' />
  if (rows.length === 0) {
    return <EmptyState className='min-h-40' title={t('No matching accounts')} />
  }
  return (
    <div className='-mx-3 overflow-x-auto px-3 sm:mx-0 sm:px-0'>
      <Table className='min-w-[34rem]'>
        <TableHeader>
          <TableRow>
            <TableHead>{t('ID')}</TableHead>
            <TableHead>{t('Username')}</TableHead>
            <TableHead>{t('Status')}</TableHead>
            <TableHead>{t('Reason')}</TableHead>
            <TableHead className='w-28 text-right'>{t('Actions')}</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {rows.map((row) => (
            <TableRow key={row.id}>
              <TableCell className='text-xs tabular-nums'>
                {formatNumber(row.id, intlLocale)}
              </TableCell>
              <TableCell className='text-xs font-medium'>
                {row.username}
              </TableCell>
              <TableCell>
                <Badge
                  variant={row.enabled ? 'default' : 'destructive'}
                  className='text-[10px]'
                >
                  {row.enabled ? t('Enabled') : t('Disabled')}
                </Badge>
              </TableCell>
              <TableCell className='text-muted-foreground max-w-52 truncate text-xs'>
                {row.reason || '-'}
              </TableCell>
              <TableCell className='text-right'>
                <Tooltip>
                  <TooltipTrigger>
                    <Button
                      variant='outline'
                      size='sm'
                      className='h-7 text-xs'
                      disabled={actionsDisabled}
                      onClick={() => onAction(row, !row.enabled)}
                    >
                      {row.enabled ? (
                        <Lock className='size-3' />
                      ) : (
                        <Unlock className='size-3' />
                      )}
                      {row.enabled ? t('Disable') : t('Enable')}
                    </Button>
                  </TooltipTrigger>
                  <TooltipContent>
                    {row.enabled
                      ? t('Disabling also revokes tokens and sessions')
                      : t(
                          'Enabling restores tokens; sign-in is required again'
                        )}
                  </TooltipContent>
                </Tooltip>
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </div>
  )
}

// ── 规则卡片（逐规则 promote / demote）──
function RulesCard() {
  const { t } = useTranslation()
  const qc = useQueryClient()
  const [target, setTarget] = useState<RuleRow | null>(null)
  const rulesQ = useJson<{ success: boolean; data: { rules: RuleRow[] } }>(
    QUERY_KEYS.rules,
    '/api/account-access/rules'
  )
  const rules = useMemo(
    () => rulesQ.data?.data?.rules ?? [],
    [rulesQ.data?.data?.rules]
  )

  const setMode = useMutation({
    mutationFn: async (v: { id: string; mode: 'shadow' | 'enforce' }) => {
      await api.put(`/api/account-access/rules/${encodeURIComponent(v.id)}`, {
        mode: v.mode,
        note:
          v.mode === 'enforce'
            ? t('Promoted from console')
            : t('Demoted from console'),
      })
    },
    onSuccess: async () => {
      toast.success(t('Rule mode updated'))
      setTarget(null)
      await qc.invalidateQueries({ queryKey: QUERY_KEYS.rules })
      await qc.invalidateQueries({ queryKey: QUERY_KEYS.audit })
      await qc.invalidateQueries({ queryKey: ['user-ban-reasons'] })
    },
    onError: (error) => handleServerError(error, t('Failed to update rule')),
  })

  const nextMode: 'shadow' | 'enforce' =
    target?.mode === 'enforce' ? 'shadow' : 'enforce'

  return (
    <Card>
      <CardHeader className='pb-2'>
        <CardTitle className='flex items-center gap-2 text-sm'>
          {t('Detection rules (declarative / per-rule shadow)')}
          <SectionHint>
            {t(
              'All rules observe only by default. Promoting to enforce requires explicit action and a false-positive review; even in enforce mode the ceiling stays challenge and no account is banned automatically.'
            )}
          </SectionHint>
        </CardTitle>
        <CardDescription className='text-xs'>
          {t(
            'A promoted rule still has no effect while the master switch is off.'
          )}
        </CardDescription>
      </CardHeader>
      <CardContent>
        <RuleGrid
          rules={rules}
          isLoading={rulesQ.isLoading}
          onSelect={setTarget}
        />
      </CardContent>

      <ConfirmDialog
        open={Boolean(target)}
        onOpenChange={(v) => !v && setTarget(null)}
        title={
          nextMode === 'enforce'
            ? t('Promote rule to enforce?')
            : t('Demote rule to shadow?')
        }
        desc={
          nextMode === 'enforce'
            ? t(
                'This rule may now produce challenge decisions once the master switch is on. Review the shadow report first and confirm the false-positive rate is acceptable.'
              )
            : t(
                'This rule returns to observe-only mode and will never produce a decision.'
              )
        }
        destructive={nextMode === 'enforce'}
        isLoading={setMode.isPending}
        handleConfirm={() =>
          target && setMode.mutate({ id: target.id, mode: nextMode })
        }
        confirmText={t('Confirm')}
      />
    </Card>
  )
}

function RuleGrid({
  rules,
  isLoading,
  onSelect,
}: {
  rules: RuleRow[]
  isLoading: boolean
  onSelect: (rule: RuleRow) => void
}) {
  const { t } = useTranslation()
  if (isLoading) return <Skeleton className='h-40' />
  if (rules.length === 0) {
    return <EmptyState className='min-h-40' title={t('No rules configured')} />
  }
  return (
    <div className='grid gap-2 sm:grid-cols-2 xl:grid-cols-3'>
      {rules.map((r) => (
        <Card key={r.id} className='gap-0 overflow-hidden py-0'>
          {/* 标题独占一行，状态胶囊放下面，窄屏不再与标题抢宽 */}
          <CardContent className='space-y-2 px-3.5 py-3'>
            <div className='text-sm font-semibold'>{t(r.label)}</div>
            <div className='flex flex-wrap items-center gap-1.5'>
              <Badge
                variant={r.mode === 'shadow' ? 'secondary' : 'destructive'}
                className='text-[10px]'
              >
                {enumLabel(t, r.mode)}
              </Badge>
              <span className='text-muted-foreground font-mono text-[10px]'>
                {r.id} · v{r.version}
              </span>
            </div>
            {/* 条件改成 2 列键值，避免三枚芯片粘连/掉行 */}
            <div className='bg-muted/30 grid grid-cols-2 gap-x-3 gap-y-1.5 rounded-md px-2.5 py-2 text-[11px]'>
              <div className='text-muted-foreground'>{t('Min signals')}</div>
              <div className='text-right font-medium tabular-nums'>
                {r.min_signals}
              </div>
              <div className='text-muted-foreground'>{t('Min score')}</div>
              <div className='text-right font-medium tabular-nums'>
                {r.min_score}
              </div>
              <div className='text-muted-foreground'>{t('Action cap')}</div>
              <div className='text-right font-medium'>
                {enumLabel(t, r.max_action)}
              </div>
            </div>
            <Button
              variant={r.mode === 'shadow' ? 'outline' : 'secondary'}
              size='sm'
              className='h-8 w-full text-xs'
              onClick={() => onSelect(r)}
            >
              {r.mode === 'shadow' ? (
                <>
                  <ShieldAlert className='size-3' />
                  {t('Promote to enforce')}
                </>
              ) : (
                <>
                  <ShieldCheck className='size-3' />
                  {t('Demote to shadow')}
                </>
              )}
            </Button>
          </CardContent>
        </Card>
      ))}
    </div>
  )
}

// ── 令牌名 Tab ──

function useAccessTokenRevoke() {
  const { t } = useTranslation()
  const qc = useQueryClient()
  const currentUser = useAuthStore((state) => state.auth.user)
  const canRevokeToken =
    hasPermission(currentUser, 'risk', 'write') &&
    hasPermission(currentUser, 'risk_ban', 'ban')
  const [target, setTarget] = useState<TokenRow | null>(null)
  const [reason, setReason] = useState('')

  const revoke = useMutation({
    mutationFn: async (value: { id: number; reason: string }) => {
      await api.post(`/api/account-access/tokens/${value.id}/revoke`, {
        reason: value.reason,
      })
    },
    onSuccess: async () => {
      toast.success(t('Token revoked'))
      setTarget(null)
      setReason('')
      await qc.invalidateQueries({ queryKey: QUERY_KEYS.tokens })
      await qc.invalidateQueries({ queryKey: QUERY_KEYS.audit })
    },
    onError: (error) => handleServerError(error, t('Operation failed')),
  })

  return {
    canRevokeToken,
    isPending: revoke.isPending,
    open: (token: TokenRow) => {
      setReason('')
      setTarget(token)
    },
    dialog: (
      <ConfirmDialog
        open={Boolean(target)}
        onOpenChange={(open) => !open && setTarget(null)}
        title={t('Confirm revoke token')}
        desc={t(
          'This disables the token immediately. Its data is kept and it can be re-enabled later. The action is written to the audit log.'
        )}
        destructive
        isLoading={revoke.isPending}
        handleConfirm={() => target && revoke.mutate({ id: target.id, reason })}
        confirmText={t('Confirm')}
      >
        <div className='space-y-2'>
          <Label className='text-xs'>{t('Reason')}</Label>
          <Input
            value={reason}
            onChange={(event) => setReason(event.target.value)}
            placeholder={t('Revoked from token name farming console')}
          />
        </div>
      </ConfirmDialog>
    ),
  }
}

/**
 * 令牌检索 + 吊销。
 *
 * 令牌名刷 Tab 原来只给 pattern 聚类，看到可疑前缀也定位不到具体令牌。
 * 这里按令牌名 / 用户名 / 用户 ID 查，查到就地下线单条令牌（status 2），
 * 可再启用恢复；不返回 key 本体，避免凭据出现在管理界面上。
 */
function TokenLookup() {
  const { t } = useTranslation()
  const intlLocale = useIntlLocale()
  const revoke = useAccessTokenRevoke()
  const currentUser = useAuthStore((state) => state.auth.user)
  const canReadRisk = hasPermission(currentUser, 'risk', 'read')
  const canRevokeToken =
    hasPermission(currentUser, 'risk', 'write') &&
    hasPermission(currentUser, 'risk_ban', 'ban')
  const [input, setInput] = useState('')
  const [keyword, setKeyword] = useState('')

  const tokensQ = useQuery<{ success: boolean; data: TokenRow[] }>({
    queryKey: [...QUERY_KEYS.tokens, keyword],
    queryFn: async () => {
      const res = await api.get('/api/account-access/tokens', {
        params: { keyword: keyword || undefined, limit: 50 },
      })
      return requireServerSuccess(
        res.data as { success: boolean; data: TokenRow[] }
      )
    },
    enabled: canReadRisk,
    refetchOnWindowFocus: false,
  })
  const rows = tokensQ.data?.data ?? []

  const submit = () => setKeyword(input.trim())

  return (
    <div className='space-y-2'>
      <div className='flex flex-wrap items-center gap-2'>
        <Input
          value={input}
          onChange={(e) => setInput(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') submit()
          }}
          placeholder={t('Search token name / username / user ID')}
          aria-label={t('Search token name / username / user ID')}
          className='h-8 max-w-72 text-xs'
        />
        <Button size='sm' className='h-8 gap-1 text-xs' onClick={submit}>
          <Search className='size-3' />
          {t('Search')}
        </Button>
        {keyword || input ? (
          <Button
            variant='ghost'
            size='sm'
            className='h-8 text-xs'
            onClick={() => {
              setInput('')
              setKeyword('')
            }}
          >
            {t('Clear')}
          </Button>
        ) : null}
      </div>

      {tokensQ.isError && <QueryError onRetry={() => void tokensQ.refetch()} />}
      {tokensQ.isLoading && <Skeleton className='h-32' />}
      {tokensQ.isSuccess && rows.length === 0 && (
        <EmptyState className='min-h-32' title={t('No matching tokens')} />
      )}
      {tokensQ.isSuccess && rows.length > 0 && (
        <div className='-mx-3 overflow-x-auto px-3 sm:mx-0 sm:px-0'>
          <Table className='min-w-[40rem]'>
            <TableHeader>
              <TableRow>
                <TableHead>{t('ID')}</TableHead>
                <TableHead>{t('Token name')}</TableHead>
                <TableHead>{t('User')}</TableHead>
                <TableHead>{t('Status')}</TableHead>
                <TableHead className='text-right'>
                  {t('Remaining quota')}
                </TableHead>
                <TableHead>{t('Created at')}</TableHead>
                {canRevokeToken ? (
                  <TableHead className='w-20'>{t('Action')}</TableHead>
                ) : null}
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.map((row) => (
                <TableRow key={row.id}>
                  <TableCell className='text-muted-foreground text-xs tabular-nums'>
                    {row.id}
                  </TableCell>
                  <TableCell className='max-w-40 truncate text-xs'>
                    {row.name || '-'}
                  </TableCell>
                  <TableCell className='text-muted-foreground max-w-40 truncate text-xs'>
                    {row.username || row.display_name || '-'}
                    <span className='ml-1 opacity-60'>#{row.user_id}</span>
                  </TableCell>
                  <TableCell>
                    <Badge
                      variant={row.status === 1 ? 'outline' : 'secondary'}
                      className='text-[10px]'
                    >
                      {t(tokenStatusLabelKey(row.status))}
                    </Badge>
                  </TableCell>
                  <TableCell className='text-right text-xs tabular-nums'>
                    {row.unlimited_quota
                      ? '∞'
                      : formatQuotaWithCurrency(row.remain_quota, {
                          showSymbol: false,
                        })}
                  </TableCell>
                  <TableCell className='text-muted-foreground text-xs'>
                    {formatTimestamp(row.created_time, intlLocale)}
                  </TableCell>
                  {canRevokeToken ? (
                    <TableCell>
                      <Button
                        variant='outline'
                        size='sm'
                        className='text-destructive h-7 px-2 text-xs'
                        disabled={row.status !== 1 || revoke.isPending}
                        onClick={() => revoke.open(row)}
                      >
                        {t('Revoke')}
                      </Button>
                    </TableCell>
                  ) : null}
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      )}

      {revoke.dialog}
    </div>
  )
}

function TokenPatternsCard() {
  const { t } = useTranslation()
  const intlLocale = useIntlLocale()
  const currentUser = useAuthStore((state) => state.auth.user)
  const canReadRisk = hasPermission(currentUser, 'risk', 'read')
  const canWriteRisk =
    hasPermission(currentUser, 'risk', 'write') &&
    hasPermission(currentUser, 'risk_ban', 'ban')

  const clustersQ = useJson<{
    success: boolean
    data: { clusters: ClusterRow[] }
  }>(QUERY_KEYS.clusters, '/api/account-access/token-patterns', canReadRisk)
  const clusters = useMemo(
    () => clustersQ.data?.data?.clusters ?? [],
    [clustersQ.data?.data?.clusters]
  )

  return (
    <Card>
      <CardHeader className='pb-2'>
        <CardTitle className='text-sm'>
          {t('Token name pattern farming detection')}
        </CardTitle>
        <CardDescription className='text-xs'>
          {t(
            'Prefix patterns (t_ / Germany* / letters plus digits / pure numeric / random buckets) are inferred automatically. A finding requires cluster size, distinct users and time concentration together; clusters with too many protected users are discarded.'
          )}
        </CardDescription>
      </CardHeader>
      <CardContent>
        <div className='space-y-3'>
          <div className='space-y-2'>
            <div className='text-muted-foreground text-xs font-medium'>
              {canWriteRisk ? t('Find and revoke a token') : t('Find tokens')}
            </div>
            <TokenLookup />
          </div>
          <Separator />
          <TokenPatternTable
            rows={clusters}
            isError={clustersQ.isError}
            isLoading={clustersQ.isLoading}
            onRetry={() => void clustersQ.refetch()}
            intlLocale={intlLocale}
          />
        </div>
      </CardContent>
    </Card>
  )
}

function TokenPatternTable({
  rows,
  isError,
  isLoading,
  onRetry,
  intlLocale,
}: {
  rows: ClusterRow[]
  isError: boolean
  isLoading: boolean
  onRetry: () => void
  intlLocale?: string
}) {
  const { t } = useTranslation()
  const [expanded, setExpanded] = useState<{
    kind: string
    pattern: string
  } | null>(null)
  if (isError) return <QueryError onRetry={onRetry} />
  if (isLoading) return <Skeleton className='h-40' />
  if (rows.length === 0) {
    return (
      <EmptyState
        className='min-h-40'
        title={t(
          'No suspicious patterns (or all excluded by protection signals)'
        )}
      />
    )
  }
  return (
    <div className='-mx-3 overflow-x-auto px-3 sm:mx-0 sm:px-0'>
      <Table className='min-w-[34rem]'>
        <TableHeader>
          <TableRow>
            <TableHead>{t('Pattern')}</TableHead>
            <TableHead>{t('Type')}</TableHead>
            <TableHead>{t('Name count')}</TableHead>
            <TableHead>{t('Distinct users')}</TableHead>
            <TableHead>{t('Window')}</TableHead>
            <TableHead>{t('Sample users')}</TableHead>
            <TableHead>{t('Action')}</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {rows.map((c, index) => {
            const isExpanded =
              expanded?.kind === c.kind && expanded.pattern === c.pattern
            const detailsId = `token-pattern-details-${index}`
            return (
              <Fragment key={`${c.kind}:${c.pattern}`}>
                <TableRow>
                  <TableCell className='font-mono text-xs'>
                    {c.pattern}
                  </TableCell>
                  <TableCell>
                    <Badge variant='outline' className='text-[10px]'>
                      {enumLabel(t, c.kind)}
                    </Badge>
                  </TableCell>
                  <TableCell className='tabular-nums'>
                    {formatNumber(c.count, intlLocale)}
                  </TableCell>
                  <TableCell className='tabular-nums'>
                    {formatNumber(c.users, intlLocale)}
                  </TableCell>
                  <TableCell className='text-muted-foreground text-xs'>
                    {c.first_at
                      ? new Date(c.first_at * 1000).toLocaleDateString(
                          intlLocale
                        )
                      : '-'}
                  </TableCell>
                  <TableCell className='text-muted-foreground max-w-40 truncate font-mono text-[10px]'>
                    {c.sample_user_ids?.length
                      ? c.sample_user_ids.join(', ')
                      : '-'}
                  </TableCell>
                  <TableCell>
                    <Button
                      variant='outline'
                      size='sm'
                      className='h-7 text-xs whitespace-nowrap'
                      aria-expanded={isExpanded}
                      aria-controls={detailsId}
                      onClick={() =>
                        setExpanded(
                          isExpanded
                            ? null
                            : { kind: c.kind, pattern: c.pattern }
                        )
                      }
                    >
                      {isExpanded
                        ? t('Hide token details')
                        : t('View matching tokens')}
                    </Button>
                  </TableCell>
                </TableRow>
                {isExpanded ? (
                  <TableRow id={detailsId}>
                    <TableCell colSpan={7} className='bg-muted/20 p-3'>
                      <TokenPatternDetails
                        key={`${c.kind}:${c.pattern}`}
                        cluster={c}
                        intlLocale={intlLocale}
                      />
                    </TableCell>
                  </TableRow>
                ) : null}
              </Fragment>
            )
          })}
        </TableBody>
      </Table>
    </div>
  )
}

function tokenStatusLabelKey(status: number): string {
  return tokenStatusLabelKeys[status] ?? tokenStatusLabelKeys[4]
}

const tokenStatusLabelKeys: Record<number, string> = {
  1: 'Enabled',
  2: 'Revoked',
  3: 'Expired',
  4: 'Exhausted',
}

function TokenPatternDetails({
  cluster,
  intlLocale,
}: {
  cluster: ClusterRow
  intlLocale?: string
}) {
  const { t } = useTranslation()
  const revoke = useAccessTokenRevoke()
  const currentUser = useAuthStore((state) => state.auth.user)
  const canReadRisk = hasPermission(currentUser, 'risk', 'read')
  const canRevokeToken = revoke.canRevokeToken
  const [page, setPage] = useState(1)
  const [pageSize, setPageSize] = useState(50)
  const detailsQ = useQuery<{
    success: boolean
    data: TokenPatternPage
  }>({
    queryKey: [
      ...QUERY_KEYS.tokens,
      'pattern',
      cluster.kind,
      cluster.pattern,
      page,
      pageSize,
    ],
    queryFn: async () => {
      const res = await api.get('/api/account-access/token-patterns/tokens', {
        params: {
          kind: cluster.kind,
          pattern: cluster.pattern,
          page,
          page_size: pageSize,
        },
      })
      return requireServerSuccess(
        res.data as { success: boolean; data: TokenPatternPage }
      )
    },
    enabled: canReadRisk,
    refetchOnWindowFocus: false,
  })
  const result = detailsQ.data?.data
  const tokens = result?.items ?? []
  const { table } = useDataTable({
    data: tokens,
    columns: [],
    totalCount: result?.total ?? 0,
    manualPagination: true,
    pagination: { pageIndex: page - 1, pageSize },
    onPaginationChange: (updater) => {
      const next =
        typeof updater === 'function'
          ? updater({ pageIndex: page - 1, pageSize })
          : updater
      setPage(next.pageIndex + 1)
      setPageSize(next.pageSize)
    },
    columnVisibilityStorageKey: false,
    columnSizingStorageKey: false,
  })

  return (
    <div className='space-y-2'>
      <div className='text-muted-foreground text-xs'>
        {t(
          'Process clusters count recent names retained in this process (up to 2,000) and exclude protected users. Database details include all current non-deleted tokens matching the pattern, regardless of age or status.'
        )}
      </div>
      <div className='flex flex-wrap gap-2'>
        <Badge variant='secondary' className='text-[10px]'>
          {t('Observed in process')}: {formatNumber(cluster.count, intlLocale)}
        </Badge>
        <Badge variant='outline' className='text-[10px]'>
          {t('Database matches')}:{' '}
          {formatNumber(result?.total ?? 0, intlLocale)}
        </Badge>
      </div>

      {detailsQ.isError && (
        <QueryError onRetry={() => void detailsQ.refetch()} />
      )}
      {detailsQ.isLoading && <Skeleton className='h-32' />}
      {detailsQ.isSuccess && tokens.length === 0 && (
        <EmptyState
          className='min-h-24'
          title={t('No tokens currently match this pattern.')}
        />
      )}
      {detailsQ.isSuccess && tokens.length > 0 && (
        <>
          <div className='overflow-x-auto'>
            <Table className='min-w-[58rem]'>
              <TableHeader>
                <TableRow>
                  <TableHead>{t('ID')}</TableHead>
                  <TableHead>{t('Token name')}</TableHead>
                  <TableHead>{t('User')}</TableHead>
                  <TableHead>{t('Status')}</TableHead>
                  <TableHead className='text-right'>
                    {t('Remaining quota')}
                  </TableHead>
                  <TableHead className='text-right'>
                    {t('Used quota')}
                  </TableHead>
                  <TableHead>{t('Created at')}</TableHead>
                  <TableHead>{t('Last accessed')}</TableHead>
                  {canRevokeToken ? <TableHead>{t('Action')}</TableHead> : null}
                </TableRow>
              </TableHeader>
              <TableBody>
                {tokens.map((token) => (
                  <TableRow key={token.id}>
                    <TableCell className='text-muted-foreground text-xs tabular-nums'>
                      {token.id}
                    </TableCell>
                    <TableCell className='max-w-40 truncate text-xs'>
                      {token.name || '-'}
                    </TableCell>
                    <TableCell className='max-w-48 truncate text-xs'>
                      <div>{token.username || '-'}</div>
                      {token.display_name &&
                      token.display_name !== token.username ? (
                        <div className='text-muted-foreground truncate text-[10px]'>
                          {token.display_name}
                        </div>
                      ) : null}
                      <div className='text-muted-foreground text-[10px]'>
                        #{token.user_id}
                      </div>
                    </TableCell>
                    <TableCell>
                      <Badge
                        variant={token.status === 1 ? 'outline' : 'secondary'}
                        className='text-[10px]'
                      >
                        {t(tokenStatusLabelKey(token.status))}
                      </Badge>
                    </TableCell>
                    <TableCell className='text-right text-xs tabular-nums'>
                      {token.unlimited_quota
                        ? '∞'
                        : formatQuotaWithCurrency(token.remain_quota, {
                            showSymbol: false,
                          })}
                    </TableCell>
                    <TableCell className='text-right text-xs tabular-nums'>
                      {formatQuotaWithCurrency(token.used_quota, {
                        showSymbol: false,
                      })}
                    </TableCell>
                    <TableCell className='text-muted-foreground text-xs'>
                      {formatTimestamp(token.created_time, intlLocale)}
                    </TableCell>
                    <TableCell className='text-muted-foreground text-xs'>
                      {formatTimestamp(token.accessed_time, intlLocale)}
                    </TableCell>
                    {canRevokeToken ? (
                      <TableCell>
                        <Button
                          variant='outline'
                          size='sm'
                          className='text-destructive h-7 px-2 text-xs'
                          disabled={token.status !== 1 || revoke.isPending}
                          onClick={() => revoke.open(token)}
                        >
                          {t('Revoke')}
                        </Button>
                      </TableCell>
                    ) : null}
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
          <DataTablePagination table={table} compact />
        </>
      )}

      {revoke.dialog}
    </div>
  )
}

// ── 审计 Tab ──
function AuditCard() {
  const { t } = useTranslation()
  const intlLocale = useIntlLocale()
  const auditQ = useJson<{ success: boolean; data: AuditRow[] }>(
    QUERY_KEYS.audit,
    '/api/account-access/audit?limit=50'
  )
  const audits = auditQ.data?.data ?? []

  return (
    <Card>
      <CardHeader className='pb-2'>
        <CardTitle className='text-sm'>{t('Decision audit log')}</CardTitle>
        <CardDescription className='text-xs'>
          {t(
            'Every ban, unban, rule change and master switch change carries a decision id, actor, source, rule and version for full traceability.'
          )}
        </CardDescription>
      </CardHeader>
      <CardContent>
        <AuditTable
          rows={audits}
          isError={auditQ.isError}
          isLoading={auditQ.isLoading}
          onRetry={() => void auditQ.refetch()}
          intlLocale={intlLocale}
        />
      </CardContent>
    </Card>
  )
}

function AuditTable({
  rows,
  isError,
  isLoading,
  onRetry,
  intlLocale,
}: {
  rows: AuditRow[]
  isError: boolean
  isLoading: boolean
  onRetry: () => void
  intlLocale?: string
}) {
  const { t } = useTranslation()
  if (isError) return <QueryError onRetry={onRetry} />
  if (isLoading) return <Skeleton className='h-40' />
  if (rows.length === 0) {
    return (
      <EmptyState
        className='min-h-40'
        title={t('No records yet (created after the new table is enabled)')}
      />
    )
  }
  return (
    <div className='-mx-3 overflow-x-auto px-3 sm:mx-0 sm:px-0'>
      <Table className='min-w-[34rem]'>
        <TableHeader>
          <TableRow>
            <TableHead>{t('Time')}</TableHead>
            <TableHead>{t('User')}</TableHead>
            <TableHead>{t('Actor')}</TableHead>
            <TableHead>{t('Action')}</TableHead>
            <TableHead>{t('Source')}</TableHead>
            <TableHead>{t('Decision ID')}</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {rows.map((a) => (
            <TableRow key={a.id}>
              <TableCell className='text-muted-foreground text-xs'>
                {formatTimestamp(a.created_at, intlLocale)}
              </TableCell>
              <TableCell className='tabular-nums'>
                {formatNumber(a.user_id, intlLocale)}
              </TableCell>
              <TableCell className='tabular-nums'>
                {a.actor_id ? formatNumber(a.actor_id, intlLocale) : '-'}
              </TableCell>
              <TableCell>
                <Badge
                  variant={a.action === 'enable' ? 'default' : 'secondary'}
                  className='text-[10px]'
                >
                  {enumLabel(t, a.action)}
                </Badge>
              </TableCell>
              <TableCell className='text-xs'>
                {enumLabel(t, a.source)}
              </TableCell>
              <TableCell className='text-muted-foreground font-mono text-[10px]'>
                {a.decision_id}
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </div>
  )
}
