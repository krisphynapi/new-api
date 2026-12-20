import { useQuery, useQueryClient } from '@tanstack/react-query'
import { ChevronRight, RefreshCw, Trash2 } from 'lucide-react'
import { useEffect, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog'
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
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { ROLE } from '@/lib/roles'
import { useAuthStore } from '@/stores/auth-store'

import {
  deleteFingerprintJob,
  getFingerprintCatalog,
  listFingerprintJobs,
  type FingerprintDecision,
  type FingerprintJobSummary,
} from '../api'
import { FingerprintDetailDialog } from './fingerprint-detail-dialog'
import { FingerprintPalette } from './fingerprint-palette'

const PAGE_SIZE = 20
const ALL = '__all__'

function formatPercent(value: number | null | undefined): string {
  if (value === null || value === undefined || !Number.isFinite(value))
    return '—'
  return `${(value * 100).toFixed(2)}%`
}

function decisionVariant(decision: FingerprintDecision | '' | undefined) {
  switch (decision) {
    case 'scored':
      return 'default' as const
    case 'partial':
      return 'secondary' as const
    case 'not_model':
      return 'destructive' as const
    default:
      return 'outline' as const
  }
}

function decisionLabel(decision: FingerprintDecision | '' | undefined): string {
  switch (decision) {
    case 'scored':
      return 'Scored'
    case 'partial':
      return 'Partial'
    case 'not_model':
      return 'Not a language model'
    case 'unscorable':
      return 'Not scorable'
    default:
      return 'Pending'
  }
}

export function FingerprintRecordsCard() {
  const { t } = useTranslation()
  const queryClient = useQueryClient()
  const currentUser = useAuthStore((state) => state.auth.user)
  const canDelete = (currentUser?.role ?? 0) >= ROLE.ADMIN

  const [offset, setOffset] = useState(0)
  const [filterGroup, setFilterGroup] = useState(ALL)
  const [filterModel, setFilterModel] = useState(ALL)
  const [detailId, setDetailId] = useState<number | null>(null)
  const [pendingDeleteId, setPendingDeleteId] = useState<number | null>(null)
  const [deleting, setDeleting] = useState(false)

  const catalogQuery = useQuery({
    queryKey: ['fingerprint', 'catalog'],
    queryFn: getFingerprintCatalog,
    staleTime: 60_000,
  })
  const groups = useMemo(() => catalogQuery.data ?? [], [catalogQuery.data])
  const filterModels = useMemo(() => {
    if (filterGroup === ALL) {
      return Array.from(new Set(groups.flatMap((item) => item.models))).sort()
    }
    return groups.find((item) => item.group === filterGroup)?.models ?? []
  }, [groups, filterGroup])
  const groupOptions = groups.map((item) => ({
    value: item.group,
    label: item.group,
  }))

  const jobsQuery = useQuery({
    queryKey: ['fingerprint', 'jobs', offset, filterGroup, filterModel],
    queryFn: () =>
      listFingerprintJobs({
        limit: PAGE_SIZE,
        offset,
        group: filterGroup === ALL ? undefined : filterGroup,
        model: filterModel === ALL ? undefined : filterModel,
      }),
    staleTime: 8_000,
    refetchInterval: (query) => {
      const rows = query.state.data?.jobs ?? []
      return rows.some(
        (job) => job.status === 'queued' || job.status === 'running'
      )
        ? 5_000
        : false
    },
  })

  useEffect(() => {
    if (filterModel !== ALL && !filterModels.includes(filterModel)) {
      setFilterModel(ALL)
    }
  }, [filterModel, filterModels])

  const jobs = jobsQuery.data?.jobs ?? []
  const total = jobsQuery.data?.total ?? 0

  const handleDeleteRecord = async () => {
    if (pendingDeleteId === null || deleting) return
    setDeleting(true)
    try {
      await deleteFingerprintJob(pendingDeleteId)
      toast.success(t('Record deleted'))
      if (detailId === pendingDeleteId) setDetailId(null)
      setPendingDeleteId(null)
      await jobsQuery.refetch()
      void queryClient.invalidateQueries({ queryKey: ['fingerprint', 'job'] })
    } catch (error: unknown) {
      toast.error(error instanceof Error ? error.message : String(error))
    } finally {
      setDeleting(false)
    }
  }

  return (
    <>
      <Card>
        <CardHeader>
          <CardTitle>{t('Fingerprint detection records')}</CardTitle>
          <CardDescription>
            {t(
              'Every finished task is public: which group and model was tested, what the bank said and how each candidate scored. Who ran it stays private. Click a record to open its details.'
            )}
          </CardDescription>
        </CardHeader>
        <CardContent className='space-y-3'>
          <div className='flex flex-wrap items-center gap-2'>
            <Select
              items={[{ value: ALL, label: t('All groups') }, ...groupOptions]}
              value={filterGroup}
              onValueChange={(value) => {
                setFilterGroup(value as string)
                setOffset(0)
              }}
            >
              <SelectTrigger size='sm' className='w-44'>
                <SelectValue />
              </SelectTrigger>
              <SelectContent alignItemWithTrigger={false}>
                <SelectGroup>
                  <SelectItem value={ALL}>{t('All groups')}</SelectItem>
                  {groupOptions.map((item) => (
                    <SelectItem key={item.value} value={item.value}>
                      {item.label}
                    </SelectItem>
                  ))}
                </SelectGroup>
              </SelectContent>
            </Select>
            <Select
              items={[
                { value: ALL, label: t('All models') },
                ...filterModels.map((item) => ({
                  value: item,
                  label: item,
                })),
              ]}
              value={filterModel}
              onValueChange={(value) => {
                setFilterModel(value as string)
                setOffset(0)
              }}
            >
              <SelectTrigger size='sm' className='w-52'>
                <SelectValue />
              </SelectTrigger>
              <SelectContent alignItemWithTrigger={false}>
                <SelectGroup>
                  <SelectItem value={ALL}>{t('All models')}</SelectItem>
                  {filterModels.map((item) => (
                    <SelectItem key={item} value={item}>
                      {item}
                    </SelectItem>
                  ))}
                </SelectGroup>
              </SelectContent>
            </Select>
            <Button
              variant='ghost'
              size='sm'
              className='ml-auto'
              onClick={() => void jobsQuery.refetch()}
            >
              <RefreshCw className='mr-1 size-4' />
              {t('Refresh')}
            </Button>
          </div>
          {jobs.length === 0 ? (
            <p className='text-muted-foreground text-sm'>
              {t('No records yet')}
            </p>
          ) : (
            <div className='divide-y rounded-md border text-sm'>
              {jobs.map((job: FingerprintJobSummary) => (
                <div
                  key={job.id}
                  role='button'
                  tabIndex={0}
                  aria-label={`${t('Detection record')} #${job.id}`}
                  className='hover:bg-muted/40 focus-visible:bg-muted/40 px-3 py-2 transition-colors'
                  onClick={() => setDetailId(job.id)}
                  onKeyDown={(event) => {
                    if (event.key === 'Enter' || event.key === ' ') {
                      event.preventDefault()
                      setDetailId(job.id)
                    }
                  }}
                >
                  <div className='flex flex-wrap items-center gap-2'>
                    {job.palette && job.palette.length > 0 ? (
                      <FingerprintPalette
                        cells={job.palette}
                        label={job.prediction_name || job.model}
                        className='fp-record-palette size-9 shrink-0'
                      />
                    ) : null}
                    <Badge variant={decisionVariant(job.decision)}>
                      {job.decision
                        ? t(decisionLabel(job.decision))
                        : job.status === 'failed'
                          ? t('Failed')
                          : t('Pending')}
                    </Badge>
                    <span className='font-medium'>
                      {job.prediction_name || job.model_display}
                    </span>
                    <span className='text-muted-foreground'>
                      {job.group} · {job.model}
                    </span>
                    {job.status === 'running' || job.status === 'queued' ? (
                      <span className='text-muted-foreground text-xs'>
                        {job.progress}%
                      </span>
                    ) : null}
                    <span className='text-muted-foreground ml-auto text-xs'>
                      {new Date(job.created_at * 1000).toLocaleString()}
                    </span>
                    {canDelete ? (
                      <Button
                        variant='ghost'
                        size='icon-sm'
                        className='text-muted-foreground hover:text-destructive'
                        aria-label={t('Delete this record')}
                        onClick={(event) => {
                          event.stopPropagation()
                          setPendingDeleteId(job.id)
                        }}
                      >
                        <Trash2 className='size-4' />
                      </Button>
                    ) : null}
                    <ChevronRight className='text-muted-foreground size-4 shrink-0' />
                  </div>
                  <div className='text-muted-foreground mt-1 text-xs'>
                    {job.used_outputs >= 3
                      ? formatPercent(job.probability)
                      : '—'}{' '}
                    · {t('Valid answers')}: {job.used_outputs}/3
                    {job.error ? ` · ${job.error}` : ''}
                  </div>
                </div>
              ))}
            </div>
          )}
          <div className='flex items-center justify-between'>
            <span className='text-muted-foreground text-xs'>
              {total === 0 ? 0 : offset + 1}-
              {Math.min(offset + PAGE_SIZE, total)} / {total}
            </span>
            <div className='flex gap-2'>
              <Button
                variant='outline'
                size='sm'
                disabled={offset === 0}
                onClick={() => setOffset(Math.max(0, offset - PAGE_SIZE))}
              >
                {t('Previous')}
              </Button>
              <Button
                variant='outline'
                size='sm'
                disabled={offset + PAGE_SIZE >= total}
                onClick={() => setOffset(offset + PAGE_SIZE)}
              >
                {t('Next')}
              </Button>
            </div>
          </div>
        </CardContent>
      </Card>

      <FingerprintDetailDialog
        jobId={detailId}
        onClose={() => setDetailId(null)}
        canDelete={canDelete}
        onDelete={(id) => {
          setDetailId(null)
          setPendingDeleteId(id)
        }}
      />

      <AlertDialog
        open={pendingDeleteId !== null}
        onOpenChange={(open) => {
          if (!open && !deleting) setPendingDeleteId(null)
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{t('Delete this record?')}</AlertDialogTitle>
            <AlertDialogDescription>
              {t(
                'The record and the public conclusion it wrote are removed permanently. This cannot be undone.'
              )}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={deleting}>
              {t('Cancel')}
            </AlertDialogCancel>
            <AlertDialogAction
              variant='destructive'
              disabled={deleting}
              onClick={() => void handleDeleteRecord()}
            >
              {deleting ? t('Deleting...') : t('Delete')}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  )
}