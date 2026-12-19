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
  keepPreviousData,
  useMutation,
  useQuery,
  useQueryClient,
} from '@tanstack/react-query'
import {
  Archive,
  ArrowDownLeft,
  ArrowUpRight,
  CalendarClock,
  ChevronDown,
  History,
  ImageIcon,
  Loader2,
  LockKeyhole,
  PenLine,
  ReceiptText,
  Undo2,
} from 'lucide-react'
import { AnimatePresence, motion } from 'motion/react'
import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { ConfirmDialog } from '@/components/confirm-dialog'
import { Dialog } from '@/components/dialog'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { Textarea } from '@/components/ui/textarea'
import { hasPermission } from '@/lib/admin-permissions'
import { api } from '@/lib/api'
import { MOTION_TRANSITION } from '@/lib/motion'
import { requireServerSuccess } from '@/lib/server-error-message'
import { cn } from '@/lib/utils'
import { useAuthStore } from '@/stores/auth-store'

import {
  closeLedgerPeriod,
  getLedger,
  monthOf,
  shanghai,
  ledgerPath,
  archivePath,
  money,
  type Totals,
  type Entry,
  type Filter,
  type Period,
} from '../lib/receipt'
import { ReceiptFormDialog } from './receipt-form'

const incomeKinds = new Set(['epay', 'wechat', 'alipay', 'other'])
const green = 'text-emerald-700 dark:text-emerald-400'
const red = 'text-rose-700 dark:text-rose-400'

function periodRange(period: Period, currentLabel: string) {
  const start = shanghai(period.started_at).replace('T', ' ').slice(0, 16)
  const end = period.closed_at
    ? shanghai(period.closed_at).replace('T', ' ').slice(0, 16)
    : currentLabel
  return `${start} — ${end}`
}

function Overview(props: { value: Totals; closed: boolean }) {
  const { t } = useTranslation()
  const v = props.value
  const income = v.epay + v.private
  const expenses = v.upstream + v.server + v.promotion + v.adjustments + v.other
  const net = income - expenses
  const breakdown = [
    { label: t('Epay'), value: v.epay, income: true },
    { label: t('Manual income'), value: v.private, income: true },
    { label: t('Upstream costs'), value: v.upstream },
    { label: t('Server costs'), value: v.server },
    { label: t('Promotional expenses'), value: v.promotion },
    { label: t('Refunds and fees'), value: v.adjustments },
    { label: t('Other expense'), value: v.other },
  ].filter((row) => row.value > 0)
  return (
    <div className='space-y-3'>
      <div className='grid gap-3 lg:grid-cols-3'>
        <Card className='gap-2 border-emerald-600/20 bg-emerald-500/[0.035] py-5'>
          <CardHeader className='gap-1 pb-0'>
            <CardTitle className='text-muted-foreground text-sm font-medium'>
              {t('Total income')}
            </CardTitle>
          </CardHeader>
          <CardContent>
            <strong
              className={cn('text-3xl tracking-tight tabular-nums', green)}
            >
              {money(income)}
            </strong>
          </CardContent>
        </Card>
        <Card className='gap-2 border-rose-600/20 bg-rose-500/[0.035] py-5'>
          <CardHeader className='gap-1 pb-0'>
            <CardTitle className='text-muted-foreground text-sm font-medium'>
              {t('Total expenses')}
            </CardTitle>
          </CardHeader>
          <CardContent>
            <strong className={cn('text-3xl tracking-tight tabular-nums', red)}>
              {money(expenses)}
            </strong>
          </CardContent>
        </Card>
        <Card className='gap-2 py-5'>
          <CardHeader className='gap-1 pb-0'>
            <CardTitle className='text-muted-foreground text-sm font-medium'>
              {props.closed ? t('Net income') : t('Estimated net income')}
            </CardTitle>
          </CardHeader>
          <CardContent className='flex flex-wrap items-end justify-between gap-2'>
            <strong
              className={cn(
                'text-3xl tracking-tight tabular-nums',
                net < 0 && red
              )}
            >
              {money(net)}
            </strong>
            {income > 0 && (
              <span className='text-muted-foreground pb-1 text-xs tabular-nums'>
                {t('Surplus rate')} · {((net * 100) / income).toFixed(2)}%
              </span>
            )}
          </CardContent>
        </Card>
      </div>
      <div className='grid gap-x-6 gap-y-2 rounded-lg border px-4 py-3 sm:grid-cols-2 xl:grid-cols-4'>
        {breakdown.map((row) => (
          <div key={row.label} className='flex justify-between gap-3 text-sm'>
            <span className='text-muted-foreground'>{row.label}</span>
            <span
              className={cn(
                'shrink-0 font-medium tabular-nums',
                row.income ? green : red
              )}
            >
              {row.income ? '+' : '−'}
              {money(row.value)}
            </span>
          </div>
        ))}
        {breakdown.length === 0 && (
          <span className='text-muted-foreground text-sm'>
            {t('No records')}
          </span>
        )}
      </div>
    </div>
  )
}

export function ReceiptLedger() {
  const { t } = useTranslation()
  const client = useQueryClient()
  const today = monthOf()
  const [month, setMonth] = useState(today)
  const [periodID, setPeriodID] = useState<number>()
  const [filter, setFilter] = useState<Filter>('all')
  const [page, setPage] = useState(1)
  const [form, setForm] = useState<{
    entry?: Entry
    direction: 'income' | 'expense'
  }>()
  const [target, setTarget] = useState<Entry>()
  const [image, setImage] = useState('')
  const [history, setHistory] = useState<number>()
  const [closeOpen, setCloseOpen] = useState(false)
  const [closeNote, setCloseNote] = useState('')
  const [open, setOpen] = useState(true)
  const [transactionsOpen, setTransactionsOpen] = useState(true)
  const archive = filter === 'archive'
  const params = {
    period_id: periodID ?? 0,
    filter,
    p: page,
    ...(archive ? { month } : {}),
  }
  const query = useQuery({
    queryKey: ['commerce-ledger', params],
    queryFn: () => getLedger(params),
    placeholderData: keepPreviousData,
  })
  const data = query.data
  const currentUser = useAuthStore((state) => state.auth.user)
  const canWrite =
    !archive &&
    !query.isPlaceholderData &&
    data?.can_write === true &&
    hasPermission(currentUser, 'billing_order', 'order_read') &&
    hasPermission(currentUser, 'billing_order', 'order_write')
  const activePeriodID = periodID ?? data?.period_id
  const selectedPeriod = data?.periods?.find(
    (period) => period.id === activePeriodID
  )
  const log = useQuery({
    queryKey: ['commerce-ledger', 'history', history],
    enabled: !!history,
    gcTime: 0,
    queryFn: async () => {
      const res = await api.get<{ success: boolean; data: Entry[] }>(
        `${ledgerPath}/${history}/history`
      )
      return requireServerSuccess(res.data).data
    },
  })
  function refresh() {
    setForm(undefined)
    setTarget(undefined)
    setCloseOpen(false)
    setCloseNote('')
    setPeriodID(undefined)
    setPage(1)
    void client.invalidateQueries({ queryKey: ['commerce-ledger'] })
    toast.success(t('Saved'))
  }
  const closePeriod = useMutation({
    mutationFn: () => closeLedgerPeriod(closeNote.trim(), crypto.randomUUID()),
    onSuccess: refresh,
  })
  const cancel = useMutation({
    mutationFn: async (id: number) =>
      requireServerSuccess(
        (
          await api.post(ledgerPath, {
            id,
            void: true,
            submission: crypto.randomUUID(),
          })
        ).data
      ),
    onSuccess: refresh,
  })
  const proof = useMutation({
    mutationFn: async (id: number) => {
      const res = await api.get<Blob>(
        `${archive ? archivePath : ledgerPath}/${id}/image`,
        { responseType: 'blob' }
      )
      if (!['image/jpeg', 'image/png'].includes(res.data.type)) {
        throw new Error(t('Invalid receipt image'))
      }
      return res.data
    },
    onSuccess: (blob) => setImage(URL.createObjectURL(blob)),
    gcTime: 0,
  })
  useEffect(
    () => () => {
      if (image) URL.revokeObjectURL(image)
    },
    [image]
  )
  const names: Record<Entry['kind'], string> = {
    wechat: t('WeChat Pay'),
    alipay: t('Alipay'),
    other: t('Other'),
    refund: t('Refund'),
    fee: t('Processing fee'),
    epay: t('Epay'),
    upstream: t('Upstream costs'),
    server: t('Server costs'),
    promotion: t('Promotional expenses'),
    other_expense: t('Other expense'),
    cost: t('Monthly costs'),
  }
  const filters = {
    all: t('All'),
    income: t('Income'),
    expense: t('Expenses'),
    void: t('Voided'),
  }
  function changeMonth(next: string) {
    if (/^\d{4}-\d\d$/.test(next) && next <= today) {
      setMonth(next)
      setPage(1)
    }
  }
  function row(item: Entry, audit: boolean) {
    const income = incomeKinds.has(item.kind)
    const writable = !audit && canWrite && item.kind !== 'epay'
    const stamp = shanghai(item.occurred_at).replace('T', ' ')
    return (
      <li
        key={`${item.kind}-${item.id}`}
        className='hover:bg-muted/30 grid min-w-0 gap-3 py-4 transition-colors duration-200 motion-reduce:transition-none sm:grid-cols-[minmax(0,1fr)_minmax(130px,180px)_auto] sm:items-center sm:px-3'
      >
        <div className='min-w-0 space-y-1'>
          <div className='flex flex-wrap items-center gap-2 font-medium'>
            <span>{names[item.kind]}</span>
            {item.voided && <Badge variant='destructive'>{t('Voided')}</Badge>}
            {item.kind === 'epay' && (
              <Badge variant='secondary'>{t('Automatic')}</Badge>
            )}
          </div>
          <div className='text-muted-foreground text-xs tabular-nums'>
            {item.kind === 'cost' ? stamp.slice(0, 7) : stamp}
            {item.actor > 0 && ` · ${t('Admin')} #${item.actor}`}
            {audit &&
              ` · #${item.revision} · ${shanghai(item.created_at).replace('T', ' ')}`}
          </div>
          {item.kind === 'cost' && (
            <div className='text-muted-foreground text-xs'>
              {t('Upstream costs')} {money(item.amount_fen)} ·{' '}
              {t('Server costs')} {money(item.server_fen)}
            </div>
          )}
          {item.note && (
            <div className='text-sm wrap-anywhere'>{item.note}</div>
          )}
        </div>
        <strong
          className={cn(
            'text-right text-lg tabular-nums sm:text-base',
            income ? green : red,
            item.voided && 'line-through'
          )}
        >
          {income ? '+' : '−'}
          {money(item.amount_fen + item.server_fen)}
        </strong>
        {(writable || item.has_image) && (
          <div className='flex flex-wrap justify-end gap-1'>
            {item.has_image && (
              <Button
                variant='outline'
                size='sm'
                disabled={proof.isPending}
                onClick={() => proof.mutate(item.id)}
              >
                <ImageIcon />
                {t('Payment screenshot')}
              </Button>
            )}
            {writable && !item.voided && (
              <>
                <Button
                  size='sm'
                  variant='ghost'
                  onClick={() =>
                    setForm({
                      entry: item,
                      direction: income ? 'income' : 'expense',
                    })
                  }
                >
                  <PenLine />
                  {t('Edit')}
                </Button>
                <Button
                  size='sm'
                  variant='ghost'
                  onClick={() => setTarget(item)}
                >
                  {t('Void')}
                </Button>
              </>
            )}
            {writable && (
              <Button
                size='sm'
                variant='ghost'
                onClick={() => setHistory(item.id)}
              >
                <History />
                {t('History')}
              </Button>
            )}
          </div>
        )}
      </li>
    )
  }
  const totalIncome = (data?.totals.epay ?? 0) + (data?.totals.private ?? 0)
  const totalExpense = data
    ? data.totals.upstream +
      data.totals.server +
      data.totals.promotion +
      data.totals.adjustments +
      data.totals.other
    : 0
  const net = totalIncome - totalExpense
  const activePeriod = data?.periods?.find(
    (period) => period.id === data.current_period_id
  )
  const periodOptions = (data?.periods ?? []).map((period) => ({
    value: String(period.id),
    label: `${period.closed_at ? t('Closed period') : t('Current period')} · ${periodRange(period, t('Present'))}`,
  }))
  const selectedPeriodLabel = periodOptions.find(
    (option) => option.value === String(activePeriodID ?? '')
  )?.label
  const switching = query.isFetching && !!data
  return (
    <section
      aria-label={archive ? t('Archived ledger') : t('Manual ledger')}
      className='bg-background min-w-0 rounded-xl border p-4 text-sm shadow-sm sm:p-6 lg:p-7'
    >
      <div className='flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between'>
        <div className='min-w-0 space-y-1'>
          <div className='flex flex-wrap items-center gap-2'>
            <h2 className='text-xl font-semibold tracking-tight'>
              {archive ? t('Archived ledger') : t('Manual ledger')}
            </h2>
            {!archive && activePeriod && (
              <Badge variant='outline' className='gap-1.5 font-normal'>
                <span className='size-1.5 rounded-full bg-emerald-500' />
                {t('Open period')}
              </Badge>
            )}
            {archive && (
              <Badge variant='outline' className='font-normal'>
                {month} · {t('Read-only archive')}
              </Badge>
            )}
            {switching && (
              <Loader2
                className='text-muted-foreground size-3.5 animate-spin'
                aria-hidden='true'
              />
            )}
          </div>
          {!archive && selectedPeriod && (
            <p className='text-muted-foreground flex items-center gap-1.5 text-xs tabular-nums'>
              <CalendarClock className='size-3.5 shrink-0' />
              {periodRange(selectedPeriod, t('Present'))}
            </p>
          )}
        </div>
        <div className='flex flex-wrap items-center gap-2'>
          {archive ? (
            <Input
              type='month'
              aria-label={t('Month')}
              className='h-8 w-40'
              max={today}
              value={month}
              onChange={(event) => changeMonth(event.target.value)}
            />
          ) : (
            periodOptions.length > 0 && (
              <Select
                items={periodOptions}
                value={activePeriodID ? String(activePeriodID) : undefined}
                onValueChange={(value) => {
                  if (value) {
                    setPeriodID(Number(value))
                    setPage(1)
                  }
                }}
              >
                <SelectTrigger
                  aria-label={t('Accounting period')}
                  className='w-full max-w-full sm:w-auto sm:min-w-64'
                >
                  <SelectValue placeholder={t('Accounting period')}>
                    {selectedPeriodLabel}
                  </SelectValue>
                </SelectTrigger>
                <SelectContent
                  align='start'
                  alignItemWithTrigger={false}
                  className='w-auto max-w-[calc(100vw-2rem)] min-w-(--anchor-width)'
                >
                  {periodOptions.map((option) => (
                    <SelectItem key={option.value} value={option.value}>
                      {option.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            )
          )}
          <Button
            variant='outline'
            onClick={() => {
              setFilter(archive ? 'all' : 'archive')
              setPeriodID(undefined)
              setMonth(archive ? today : monthOf(data?.opening))
              setPage(1)
            }}
          >
            {archive ? <Undo2 /> : <Archive />}
            {archive ? t('Manual ledger') : t('Archived ledger')}
          </Button>
          {canWrite && (
            <Button variant='destructive' onClick={() => setCloseOpen(true)}>
              <LockKeyhole />
              {t('Close period')}
            </Button>
          )}
          <Button
            type='button'
            variant='ghost'
            size='icon-sm'
            aria-expanded={open}
            aria-label={open ? t('Collapse') : t('Expand')}
            onClick={() => setOpen((value) => !value)}
          >
            <ChevronDown
              className={cn(
                'size-4 transition-transform duration-200',
                open && 'rotate-180'
              )}
            />
          </Button>
        </div>
      </div>
      <AnimatePresence initial={false}>
        {open && (
          <motion.div
            initial={{ height: 0, opacity: 0 }}
            animate={{ height: 'auto', opacity: 1 }}
            exit={{ height: 0, opacity: 0 }}
            transition={MOTION_TRANSITION.fast}
            className='overflow-hidden'
          >
            <div className='space-y-5 pt-5'>
              {query.isLoading && !data && (
                <p role='status'>{t('Loading...')}</p>
              )}
              {query.isError && !data && (
                <Button variant='outline' onClick={() => void query.refetch()}>
                  {t('Retry')}
                </Button>
              )}
              {query.isError && data && (
                <div className='border-destructive/30 bg-destructive/5 flex items-center justify-between gap-3 rounded-lg border px-3 py-2 text-xs'>
                  <span className='text-destructive'>
                    {t('Failed to load')}
                  </span>
                  <Button
                    size='sm'
                    variant='outline'
                    onClick={() => void query.refetch()}
                  >
                    {t('Retry')}
                  </Button>
                </div>
              )}
              {data && (
                <div
                  className={cn(
                    'space-y-5 transition-opacity duration-150 motion-reduce:transition-none',
                    query.isPlaceholderData && 'opacity-60'
                  )}
                >
                  {archive ? (
                    <div className='rounded-lg border border-dashed px-4 py-3 text-sm'>
                      <span className='text-muted-foreground'>
                        {month} · {t('Read-only archive')}
                      </span>
                    </div>
                  ) : (
                    selectedPeriod && (
                      <div className='bg-muted/20 flex flex-wrap items-center justify-between gap-2 rounded-lg border px-4 py-3'>
                        <div className='flex items-center gap-2'>
                          {data.closed ? (
                            <LockKeyhole className='text-muted-foreground size-4' />
                          ) : (
                            <CalendarClock className='text-primary size-4' />
                          )}
                          <span className='font-medium'>
                            {data.closed
                              ? t('Closed period')
                              : t('Current period')}
                          </span>
                          <span className='text-muted-foreground hidden text-xs sm:inline'>
                            {periodRange(selectedPeriod, t('Present'))}
                          </span>
                        </div>
                        {data.closed && data.close_note && (
                          <span className='text-muted-foreground text-xs'>
                            {data.close_note}
                          </span>
                        )}
                      </div>
                    )
                  )}
                  {!archive && (
                    <Overview value={data.totals} closed={data.closed} />
                  )}
                  {canWrite && (
                    <div className='grid gap-3 sm:grid-cols-2'>
                      <Button
                        variant='outline'
                        className='h-auto min-h-28 justify-start gap-4 border-emerald-600/30 bg-emerald-500/[0.035] p-5 text-left transition-all duration-200 hover:border-emerald-600/60 hover:bg-emerald-500/[0.08] motion-reduce:transition-none sm:min-h-32 sm:p-6'
                        onClick={() => setForm({ direction: 'income' })}
                      >
                        <span className='grid size-12 shrink-0 place-items-center rounded-xl bg-emerald-500/10 text-emerald-700 dark:text-emerald-400'>
                          <ArrowDownLeft className='size-6' />
                        </span>
                        <span className='grid gap-1'>
                          <span className='text-foreground text-lg font-semibold'>
                            {t('Record income')}
                          </span>
                          <span className='text-muted-foreground text-xs font-normal'>
                            {t(
                              'WeChat Pay, Alipay and other received payments'
                            )}
                          </span>
                        </span>
                      </Button>
                      <Button
                        variant='outline'
                        className='h-auto min-h-28 justify-start gap-4 border-rose-600/30 bg-rose-500/[0.035] p-5 text-left transition-all duration-200 hover:border-rose-600/60 hover:bg-rose-500/[0.08] motion-reduce:transition-none sm:min-h-32 sm:p-6'
                        onClick={() => setForm({ direction: 'expense' })}
                      >
                        <span className='grid size-12 shrink-0 place-items-center rounded-xl bg-rose-500/10 text-rose-700 dark:text-rose-400'>
                          <ArrowUpRight className='size-6' />
                        </span>
                        <span className='grid gap-1'>
                          <span className='text-foreground text-lg font-semibold'>
                            {t('Record expense')}
                          </span>
                          <span className='text-muted-foreground text-xs font-normal'>
                            {t('Upstream, server, promotion and other costs')}
                          </span>
                        </span>
                      </Button>
                    </div>
                  )}
                  <div className='space-y-3'>
                    <div className='flex flex-wrap items-center justify-between gap-3 border-b pb-3'>
                      <div className='flex items-center gap-2'>
                        <ReceiptText className='text-muted-foreground size-4' />
                        <h3 className='text-base font-semibold'>
                          {t('Ledger transactions')}
                        </h3>
                        <span className='text-muted-foreground text-xs'>
                          {t('Showing page')} {page}
                        </span>
                        <Button
                          type='button'
                          variant='ghost'
                          size='icon-xs'
                          aria-expanded={transactionsOpen}
                          aria-label={`${transactionsOpen ? t('Collapse') : t('Expand')} ${t('Ledger transactions')}`}
                          onClick={() => setTransactionsOpen((value) => !value)}
                        >
                          <ChevronDown
                            className={cn(
                              'size-3.5 transition-transform duration-200',
                              transactionsOpen && 'rotate-180'
                            )}
                          />
                        </Button>
                      </div>
                      {!archive && (
                        <div className='bg-muted flex flex-wrap gap-1 rounded-lg p-1'>
                          {(
                            Object.keys(filters) as (keyof typeof filters)[]
                          ).map((key) => (
                            <Button
                              key={key}
                              variant='ghost'
                              size='sm'
                              aria-pressed={filter === key}
                              className={cn(
                                filter === key &&
                                  'bg-background text-foreground hover:bg-background dark:bg-input/30 shadow-xs'
                              )}
                              onClick={() => {
                                setFilter(key)
                                setPage(1)
                              }}
                            >
                              {filters[key]}
                            </Button>
                          ))}
                        </div>
                      )}
                    </div>
                    <AnimatePresence initial={false}>
                      {transactionsOpen && (
                        <motion.div
                          initial={{ height: 0, opacity: 0 }}
                          animate={{ height: 'auto', opacity: 1 }}
                          exit={{ height: 0, opacity: 0 }}
                          transition={MOTION_TRANSITION.fast}
                          className='overflow-hidden'
                        >
                          <div className='space-y-3'>
                            {data.items.length === 0 ? (
                              <div className='text-muted-foreground flex min-h-32 flex-col items-center justify-center gap-2 rounded-lg border border-dashed text-center'>
                                <ReceiptText className='size-5 opacity-60' />
                                <span>{t('No records')}</span>
                              </div>
                            ) : (
                              <ul className='max-h-[540px] divide-y overflow-y-auto rounded-lg border px-3 sm:px-4'>
                                {data.items.map((item) => row(item, false))}
                              </ul>
                            )}
                            {(page > 1 || data.more) && (
                              <div className='flex items-center justify-end gap-3 pt-2'>
                                <Button
                                  variant='outline'
                                  disabled={page === 1}
                                  onClick={() => setPage(page - 1)}
                                >
                                  {t('Previous')}
                                </Button>
                                <span className='text-muted-foreground tabular-nums'>
                                  {page}
                                </span>
                                <Button
                                  variant='outline'
                                  disabled={!data.more}
                                  onClick={() => setPage(page + 1)}
                                >
                                  {t('Next')}
                                </Button>
                              </div>
                            )}
                          </div>
                        </motion.div>
                      )}
                    </AnimatePresence>
                  </div>
                </div>
              )}
            </div>
          </motion.div>
        )}
      </AnimatePresence>
      {canWrite && form && data && (
        <ReceiptFormDialog
          entry={form.entry}
          costs={form.entry?.kind === 'cost'}
          direction={form.direction}
          month={data.month}
          opening={data.period_start}
          close={() => setForm(undefined)}
          saved={refresh}
        />
      )}
      {canWrite && target && (
        <ConfirmDialog
          open
          onOpenChange={(open) => {
            if (!open) setTarget(undefined)
          }}
          title={t('Void')}
          desc={`${names[target.kind]} · ${money(target.amount_fen + target.server_fen)}`}
          destructive
          confirmText={t('Void')}
          isLoading={cancel.isPending}
          handleConfirm={() => cancel.mutate(target.id)}
        />
      )}
      {canWrite && closeOpen && data && (
        <ConfirmDialog
          open
          onOpenChange={(open) => {
            if (!open && !closePeriod.isPending) setCloseOpen(false)
          }}
          title={t('Confirm period close')}
          desc={t(
            'Closing this period saves its totals and starts a new period.'
          )}
          confirmText={t('Close and start new period')}
          isLoading={closePeriod.isPending}
          handleConfirm={() => closePeriod.mutate()}
        >
          <div className='bg-muted/20 grid gap-3 rounded-lg border p-4'>
            <div className='flex justify-between gap-3'>
              <span>{t('Total income')}</span>
              <strong className={green}>{money(totalIncome)}</strong>
            </div>
            <div className='flex justify-between gap-3'>
              <span>{t('Total expenses')}</span>
              <strong className={red}>{money(totalExpense)}</strong>
            </div>
            <div className='flex justify-between gap-3 border-t pt-3'>
              <span className='font-medium'>{t('Net income')}</span>
              <strong className={cn('text-lg tabular-nums', net < 0 && red)}>
                {money(net)}
              </strong>
            </div>
            <label className='grid gap-2 text-sm font-medium'>
              {t('Period note')}
              <Textarea
                value={closeNote}
                maxLength={300}
                rows={2}
                onChange={(event) => setCloseNote(event.target.value)}
              />
            </label>
          </div>
        </ConfirmDialog>
      )}
      {history && (
        <Dialog
          open
          title={t('History')}
          onOpenChange={(open) => {
            if (!open) setHistory(undefined)
          }}
        >
          {log.isLoading && <p role='status'>{t('Loading...')}</p>}
          {log.isError && (
            <Button onClick={() => void log.refetch()}>{t('Retry')}</Button>
          )}
          <ul className='divide-y'>
            {log.data?.map((item) => row(item, true))}
          </ul>
        </Dialog>
      )}
      {!!image && (
        <Dialog
          open
          onOpenChange={(open) => {
            if (!open) setImage('')
          }}
          title={t('Payment screenshot')}
        >
          <img
            src={image}
            className='mx-auto max-w-full'
            alt={t('Payment screenshot')}
          />
        </Dialog>
      )}
    </section>
  )
}
