import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import {
  Archive,
  CalendarDays,
  ChevronLeft,
  ChevronRight,
  History,
  ImageIcon,
  PenLine,
  Plus,
  ReceiptText,
  Undo2,
} from 'lucide-react'
import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { ConfirmDialog } from '@/components/confirm-dialog'
import { Dialog } from '@/components/dialog'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { api } from '@/lib/api'
import { requireServerSuccess } from '@/lib/server-error-message'
import { cn } from '@/lib/utils'

import {
  getLedger,
  monthOf,
  shanghai,
  ledgerPath,
  archivePath,
  money,
  type Totals,
  type Entry,
  type Filter,
} from '../lib/receipt'
import { ReceiptFormDialog } from './receipt-form'

const green = 'text-emerald-700 dark:text-emerald-400'
const red = 'text-red-700 dark:text-red-400'

function Overview(props: {
  value: Totals
  archive: boolean
  year: boolean
  months: number
}) {
  const { t } = useTranslation()
  const v = props.value
  const revenue = v.epay + v.private
  const costs = v.upstream + v.server + v.adjustments
  const net = revenue - costs
  const ready = v.settled >= props.months
  return (
    <div className='grid min-w-0 gap-4 border-y py-4 tabular-nums md:grid-cols-3 md:gap-8'>
      {!props.archive && (
        <div className='grid content-start gap-2'>
          <span className='text-muted-foreground'>
            {props.year ? t('Annual surplus') : t('Monthly surplus')}
          </span>
          <strong
            className={cn('wrap-anywhere text-2xl', ready && net < 0 && red)}
          >
            {ready ? money(net) : t('Pending settlement')}
          </strong>
          {ready && revenue > 0 && (
            <span className='text-muted-foreground text-xs'>
              {t('Surplus rate')} · {((net * 100) / revenue).toFixed(2)}%
            </span>
          )}
        </div>
      )}
      <div className='grid content-start gap-2'>
        <div className='flex flex-wrap justify-between gap-1 font-medium'>
          {t('Total income')}
          <strong className={cn(green, 'ml-auto text-right text-lg')}>
            {money(revenue)}
          </strong>
        </div>
        <div className='flex flex-wrap justify-between gap-1'>
          {t('Epay order amount')}
          <span className='ml-auto'>{money(v.epay)}</span>
        </div>
        <div className='flex flex-wrap justify-between gap-1'>
          {t('Manual receipts')}
          <span className='ml-auto'>{money(v.private)}</span>
        </div>
      </div>
      {!props.archive && (
        <div className='grid content-start gap-2'>
          <div className='flex flex-wrap justify-between gap-1 font-medium'>
            {t('Total expenses')}
            <strong className={cn(red, 'ml-auto text-lg')}>
              {ready ? money(costs) : '—'}
            </strong>
          </div>
          <div className='flex flex-wrap justify-between gap-1'>
            {t('Upstream costs')}
            <span className='ml-auto'>
              {v.settled ? money(v.upstream) : '—'}
            </span>
          </div>
          <div className='flex flex-wrap justify-between gap-1'>
            {t('Server costs')}
            <span className='ml-auto'>{v.settled ? money(v.server) : '—'}</span>
          </div>
          {v.adjustments > 0 && (
            <div className='flex flex-wrap justify-between gap-1'>
              {t('Refunds and fees')}
              <span className='ml-auto'>{money(v.adjustments)}</span>
            </div>
          )}
        </div>
      )}
    </div>
  )
}

function shift(month: string, offset: number) {
  const date = new Date(`${month}-01T00:00:00Z`)
  date.setUTCMonth(date.getUTCMonth() + offset)
  return date.toISOString().slice(0, 7)
}

export function ReceiptLedger() {
  const { t } = useTranslation()
  const client = useQueryClient()
  const today = monthOf()
  const [month, setMonth] = useState(today)
  const [filter, setFilter] = useState<Filter>('all')
  const [page, setPage] = useState(1)
  const [form, setForm] = useState<{ entry?: Entry; costs: boolean }>()
  const [target, setTarget] = useState<Entry>()
  const [image, setImage] = useState('')
  const [history, setHistory] = useState<number>()
  const [annual, setAnnual] = useState(false)
  const archive = filter === 'archive'
  const params = { month, filter, p: page }
  const query = useQuery({
    queryKey: ['commerce-ledger', params],
    queryFn: () => getLedger(params),
    gcTime: 0,
  })
  const data = query.data
  const opening = data ? monthOf(data.opening) : ''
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
    setPage(1)
    void client.invalidateQueries({ queryKey: ['commerce-ledger'] })
    toast.success(t('Saved'))
  }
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
  const names = {
    wechat: t('WeChat Pay'),
    alipay: t('Alipay'),
    other: t('Other'),
    refund: t('Refund'),
    fee: t('Processing fee'),
    epay: t('Epay order amount'),
    cost: t('Monthly costs'),
  }
  const filters = {
    all: t('All'),
    income: t('Income'),
    expense: t('Expenses'),
    void: t('Voided'),
  }
  function changeMonth(next: string) {
    if (
      /^\d{4}-\d\d$/.test(next) &&
      next <= today &&
      next >= (archive ? '1970-01' : opening)
    ) {
      setMonth(next)
      setPage(1)
    }
  }
  function row(item: Entry, audit: boolean) {
    const expense = ['cost', 'refund', 'fee'].includes(item.kind)
    const writable =
      !audit && data?.can_write && !archive && item.kind !== 'epay'
    const stamp = shanghai(item.occurred_at).replace('T', ' ')
    return (
      <li
        key={item.kind + item.id}
        className='flex min-w-0 flex-wrap items-center gap-x-5 gap-y-2 py-3'
      >
        <div className='min-w-0 flex-1 basis-40 space-y-1'>
          <div className='flex flex-wrap items-center gap-2 font-medium'>
            {names[item.kind]}
            {item.voided && (
              <span className='text-destructive'>{t('Voided')}</span>
            )}
          </div>
          <div className='text-muted-foreground text-xs tabular-nums'>
            {item.kind === 'cost' ? stamp.slice(0, 7) : stamp}
            {item.actor > 0 && ` · ${t('Admin')} #${item.actor}`}
          </div>
          {audit && (
            <div className='text-muted-foreground text-xs'>
              #{item.revision} · {shanghai(item.created_at).replace('T', ' ')}
            </div>
          )}
          {item.kind === 'cost' && (
            <div className='text-muted-foreground text-xs'>
              {t('Upstream costs')} {money(item.amount_fen)} ·{' '}
              {t('Server costs')} {money(item.server_fen)}
            </div>
          )}
          {item.note && (
            <div className='text-xs wrap-anywhere'>{item.note}</div>
          )}
        </div>
        <strong
          className={cn(
            'ml-auto text-right tabular-nums',
            expense ? red : green,
            item.voided && 'line-through'
          )}
        >
          {expense ? '−' : '+'}
          {money(item.amount_fen + item.server_fen)}
        </strong>
        {(writable || item.has_image) && (
          <div className='flex flex-wrap justify-end gap-1 max-sm:w-full'>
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
                    setForm({ entry: item, costs: item.kind === 'cost' })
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
  const year = month.slice(0, 4)
  const months =
    (today.startsWith(year) ? Number(today.slice(5)) : 12) -
    (opening.startsWith(year) ? Number(opening.slice(5)) - 1 : 0)
  return (
    <section className='bg-background min-w-0 space-y-4 rounded-lg border p-4 text-sm sm:p-5'>
      <div className='flex flex-wrap items-center justify-between gap-3'>
        <h2 className='text-base font-semibold'>
          {archive ? t('Archived ledger') : t('Monthly ledger')}
        </h2>
        <div className='flex items-center gap-1'>
          <Button
            variant='ghost'
            size='icon'
            aria-label={t('Previous month')}
            disabled={!archive && month <= opening}
            onClick={() => changeMonth(shift(month, -1))}
          >
            <ChevronLeft />
          </Button>
          <Input
            type='month'
            aria-label={t('Month')}
            className='w-40'
            min={archive ? '1970-01' : opening}
            max={today}
            value={month}
            onChange={(e) => changeMonth(e.target.value)}
          />
          <Button
            variant='ghost'
            size='icon'
            aria-label={t('Next month')}
            disabled={month >= today}
            onClick={() => changeMonth(shift(month, 1))}
          >
            <ChevronRight />
          </Button>
        </div>
        <div className='flex flex-wrap gap-2'>
          <Button
            variant='ghost'
            onClick={() => {
              setFilter(archive ? 'all' : 'archive')
              setMonth(archive ? today : opening || today)
              setPage(1)
            }}
          >
            {archive ? <Undo2 /> : <Archive />}
            {archive ? t('Monthly ledger') : t('Archived ledger')}
          </Button>
          {!archive && data && (
            <Button variant='outline' onClick={() => setAnnual(true)}>
              <CalendarDays />
              {t('Annual summary')}
            </Button>
          )}
          {!archive && data?.can_write && (
            <>
              <Button
                variant='outline'
                onClick={() =>
                  setForm({ costs: true, entry: data.costs ?? undefined })
                }
              >
                <ReceiptText />
                {t('Monthly costs')}
              </Button>
              <Button onClick={() => setForm({ costs: false })}>
                <Plus />
                {t('Ledger entry')}
              </Button>
            </>
          )}
        </div>
      </div>
      {query.isLoading && <p role='status'>{t('Loading...')}</p>}
      {query.isError ? (
        <Button variant='outline' onClick={() => void query.refetch()}>
          {t('Retry')}
        </Button>
      ) : (
        data && (
          <>
            {(archive || month === opening) && (
              <p className='text-muted-foreground text-xs'>
                {t('Ledger opened')} ·{' '}
                {shanghai(data.opening).replace('T', ' ')} UTC+8
              </p>
            )}
            <Overview
              value={data.totals}
              archive={archive}
              year={false}
              months={1}
            />
            <div className='flex flex-wrap items-center justify-between gap-2'>
              <h3 className='font-medium'>{t('Transactions')}</h3>
              {!archive && (
                <div className='bg-muted flex flex-wrap gap-1 rounded-md p-1'>
                  {(Object.keys(filters) as (keyof typeof filters)[]).map(
                    (key) => (
                      <Button
                        key={key}
                        variant={filter === key ? 'outline' : 'ghost'}
                        size='sm'
                        aria-pressed={filter === key}
                        onClick={() => {
                          setFilter(key)
                          setPage(1)
                        }}
                      >
                        {filters[key]}
                      </Button>
                    )
                  )}
                </div>
              )}
            </div>
            {data.items.length === 0 && (
              <p className='text-muted-foreground py-5 text-center'>
                {t('No records')}
              </p>
            )}
            <ul className='divide-y'>
              {data.items.map((item) => row(item, false))}
            </ul>
            {(page > 1 || data.more) && (
              <div className='flex items-center justify-end gap-3'>
                <Button
                  variant='outline'
                  disabled={page === 1}
                  onClick={() => setPage(page - 1)}
                >
                  {t('Previous')}
                </Button>
                {page}
                <Button
                  variant='outline'
                  disabled={!data.more}
                  onClick={() => setPage(page + 1)}
                >
                  {t('Next')}
                </Button>
              </div>
            )}
            {annual && (
              <Dialog
                open
                onOpenChange={setAnnual}
                title={`${year} · ${t('Annual summary')}`}
                contentClassName='sm:max-w-4xl'
              >
                <Overview
                  value={data.year}
                  year
                  archive={false}
                  months={months}
                />
              </Dialog>
            )}
          </>
        )
      )}
      {form && data && (
        <ReceiptFormDialog
          {...form}
          month={month}
          opening={data.opening}
          close={() => setForm(undefined)}
          saved={refresh}
        />
      )}
      {target && (
        <ConfirmDialog
          open
          onOpenChange={(open) => {
            if (!open) setTarget(undefined)
          }}
          title={t('Void')}
          desc={`${names[target.kind]} · ${money(
            target.amount_fen + target.server_fen
          )}`}
          destructive
          confirmText={t('Void')}
          isLoading={cancel.isPending}
          handleConfirm={() => cancel.mutate(target.id)}
        />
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
