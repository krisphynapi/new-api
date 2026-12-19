import { useQuery, useQueryClient } from '@tanstack/react-query'
import {
  RefreshCw,
  ThumbsDown,
  ThumbsUp,
  Trash2,
} from 'lucide-react'
import { useEffect, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { Dialog } from '@/components/dialog'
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
import { Combobox } from '@/components/ui/combobox'
import { ROLE } from '@/lib/roles'
import { useAuthStore } from '@/stores/auth-store'

import { getFingerprintCatalog } from '../api'
import {
  deleteProbeJob,
  listProbeJobs,
  voteProbeJob,
  type ProbeJob,
} from '../probe-api'

const PAGE_SIZE = 10
const ALL = '__all__'

type GalleryScope = 'personal' | 'all'

function statusVariant(job: ProbeJob) {
  if (job.status === 'failed') return 'destructive' as const
  if (job.status === 'queued' || job.status === 'running')
    return 'secondary' as const
  if (job.result?.passed) return 'default' as const
  return 'outline' as const
}

export function ProbeGallery() {
  const { t } = useTranslation()
  const queryClient = useQueryClient()
  const currentUser = useAuthStore((state) => state.auth.user)
  const isAdmin = (currentUser?.role ?? 0) >= ROLE.ADMIN

  const [scope, setScope] = useState<GalleryScope>('personal')
  const [testType, setTestType] = useState(ALL)
  const [group, setGroup] = useState(ALL)
  const [model, setModel] = useState(ALL)
  const [offset, setOffset] = useState(0)
  const [detail, setDetail] = useState<ProbeJob | null>(null)
  const [pendingDeleteId, setPendingDeleteId] = useState<number | null>(null)
  const [deleting, setDeleting] = useState(false)

  const catalogQuery = useQuery({
    queryKey: ['fingerprint', 'catalog'],
    queryFn: getFingerprintCatalog,
    staleTime: 60_000,
  })
  const groups = catalogQuery.data ?? []
  const groupOptions = [
    { value: ALL, label: t('All groups') },
    ...groups.map((item) => ({ value: item.group, label: item.group })),
  ]
  const modelNames = useMemo(() => {
    const source =
      group === ALL
        ? groups.flatMap((item) => item.models)
        : (groups.find((item) => item.group === group)?.models ?? [])
    return Array.from(new Set(source)).sort()
  }, [groups, group])
  const modelOptions = [
    { value: ALL, label: t('All models') },
    ...modelNames.map((item) => ({ value: item, label: item })),
  ]
  const typeOptions = [
    { value: ALL, label: t('All types') },
    { value: 'connectivity', label: t('Connectivity test') },
    { value: 'tool_call', label: t('Tool call test') },
    { value: 'context', label: t('Context test') },
    { value: 'iq', label: t('IQ test') },
  ]

  useEffect(() => {
    if (group !== ALL && !groups.some((item) => item.group === group)) {
      setGroup(ALL)
      setModel(ALL)
    }
  }, [group, groups])
  useEffect(() => {
    if (model !== ALL && !modelNames.includes(model)) setModel(ALL)
  }, [model, modelNames])

  const listQuery = useQuery({
    queryKey: [
      'fingerprint',
      'probe',
      'list',
      scope,
      testType,
      group,
      model,
      offset,
    ],
    queryFn: () =>
      listProbeJobs({
        scope,
        test_type: testType === ALL ? undefined : testType,
        group: group === ALL ? undefined : group,
        model: model === ALL ? undefined : model,
        limit: PAGE_SIZE,
        offset,
      }),
    staleTime: 8_000,
    refetchInterval: (query) => {
      const jobs = query.state.data?.jobs ?? []
      const active = jobs.some(
        (job) => job.status === 'queued' || job.status === 'running'
      )
      return active ? 5_000 : false
    },
  })
  const jobs = listQuery.data?.jobs ?? []
  const total = listQuery.data?.total ?? 0

  const switchScope = (next: GalleryScope) => {
    setScope(next)
    setOffset(0)
  }

  const handleVote = async (job: ProbeJob, value: 1 | -1) => {
    try {
      await voteProbeJob(job.id, value)
      await queryClient.invalidateQueries({
        queryKey: ['fingerprint', 'probe', 'list'],
      })
    } catch (error: unknown) {
      toast.error(error instanceof Error ? error.message : String(error))
    }
  }

  const handleDelete = async () => {
    if (pendingDeleteId === null || deleting) return
    setDeleting(true)
    try {
      await deleteProbeJob(pendingDeleteId)
      toast.success(t('Record deleted'))
      setPendingDeleteId(null)
      if (detail?.id === pendingDeleteId) setDetail(null)
      await queryClient.invalidateQueries({
        queryKey: ['fingerprint', 'probe', 'list'],
      })
    } catch (error: unknown) {
      toast.error(error instanceof Error ? error.message : String(error))
    } finally {
      setDeleting(false)
    }
  }

  return (
    <div className='space-y-4'>
      <div className='flex flex-wrap items-center gap-2'>
        <Button
          size='sm'
          variant={scope === 'personal' ? 'default' : 'outline'}
          onClick={() => switchScope('personal')}
        >
          {t('My tests')}
        </Button>
        <Button
          size='sm'
          variant={scope === 'all' ? 'default' : 'outline'}
          onClick={() => switchScope('all')}
        >
          {t('All-site tests')}
        </Button>
        <Button
          variant='ghost'
          size='sm'
          className='ml-auto'
          onClick={() => void listQuery.refetch()}
        >
          <RefreshCw className='mr-1 size-4' />
          {t('Refresh')}
        </Button>
      </div>

      <p className='text-muted-foreground text-xs'>
        {scope === 'all'
          ? t(
              'All-site results only show completed tests and do not represent every test result. The user who ran a test is never shown.'
            )
          : t(
              'Tests you submit are queued and executed on the server; refresh or come back later to see results.'
            )}
      </p>

      <div className='flex flex-wrap items-center gap-2'>
        <Combobox
          options={typeOptions}
          aria-label={t('Test type')}
          placeholder={t('Test type')}
          className='h-8 w-40 text-sm'
          value={testType}
          onValueChange={(value) => {
            setTestType(value ?? ALL)
            setOffset(0)
          }}
        />
        <Combobox
          options={groupOptions}
          aria-label={t('Group')}
          placeholder={t('Group')}
          className='h-8 w-44 text-sm'
          value={group}
          onValueChange={(value) => {
            setGroup(value ?? ALL)
            setModel(ALL)
            setOffset(0)
          }}
        />
        <Combobox
          options={modelOptions}
          aria-label={t('Model')}
          placeholder={t('Model')}
          className='h-8 w-56 text-sm'
          value={model}
          onValueChange={(value) => {
            setModel(value ?? ALL)
            setOffset(0)
          }}
        />
      </div>

      {listQuery.isLoading ? (
        <p className='text-muted-foreground text-sm'>{t('Loading...')}</p>
      ) : jobs.length === 0 ? (
        <p className='text-muted-foreground text-sm'>{t('No records yet')}</p>
      ) : (
        <div className='grid gap-3'>
          {jobs.map((job) => {
            const result = job.result
            return (
              <div key={job.id} className='rounded-lg border p-3'>
                <div className='flex flex-wrap items-center gap-2'>
                  <Badge variant='outline'>{t(job.test_label)}</Badge>
                  <Badge variant={statusVariant(job)}>
                    {job.status === 'done'
                      ? result?.passed
                        ? t('Passed')
                        : t('Not passed')
                      : job.status === 'failed'
                        ? t('Failed')
                        : t('Queued / running')}
                  </Badge>
                  <span className='font-medium'>
                    {job.model_display || job.model}
                  </span>
                  <span className='text-muted-foreground text-xs'>
                    {job.group} · {job.model}
                  </span>
                  <span className='text-muted-foreground ml-auto text-xs'>
                    {new Date(job.created_at * 1000).toLocaleString()}
                  </span>
                </div>

                {job.test_type === 'iq' &&
                job.status === 'done' &&
                job.render_url ? (
                  <div className='mt-3 max-w-md overflow-hidden rounded-md border bg-white'>
                    <iframe
                      title={`${t('IQ test')} #${job.id}`}
                      src={job.render_url}
                      sandbox=''
                      loading='lazy'
                      className='pointer-events-none h-56 w-full'
                    />
                  </div>
                ) : null}

                <div className='mt-2 space-y-1 text-sm'>
                  {result?.summary ? <p>{result.summary}</p> : null}
                  {job.error ? (
                    <p className='text-destructive text-xs'>{job.error}</p>
                  ) : null}
                  {scope === 'personal' && job.email ? (
                    <p className='text-muted-foreground text-xs'>
                      {t('Report email')}: {job.email}
                    </p>
                  ) : null}
                </div>

                <div className='mt-2 flex flex-wrap items-center gap-2'>
                  <Button
                    size='sm'
                    variant='ghost'
                    onClick={() => setDetail(job)}
                  >
                    {t('View details')}
                  </Button>
                  {scope === 'all' ? (
                    <>
                      <Button
                        size='sm'
                        variant='ghost'
                        onClick={() => void handleVote(job, 1)}
                      >
                        <ThumbsUp className='mr-1 size-4' />
                        {job.like_count}
                      </Button>
                      <Button
                        size='sm'
                        variant='ghost'
                        onClick={() => void handleVote(job, -1)}
                      >
                        <ThumbsDown className='mr-1 size-4' />
                        {typeof job.dislike_count === 'number'
                          ? job.dislike_count
                          : t('Dislike')}
                      </Button>
                      {isAdmin ? (
                        <Button
                          size='icon-sm'
                          variant='ghost'
                          className='text-muted-foreground hover:text-destructive ml-auto'
                          aria-label={t('Delete this record')}
                          onClick={() => setPendingDeleteId(job.id)}
                        >
                          <Trash2 className='size-4' />
                        </Button>
                      ) : null}
                    </>
                  ) : null}
                </div>
              </div>
            )
          })}
        </div>
      )}

      <div className='flex items-center justify-between'>
        <span className='text-muted-foreground text-xs'>
          {total === 0 ? 0 : offset + 1}-{Math.min(offset + PAGE_SIZE, total)} /{' '}
          {total}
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

      <Dialog
        open={detail !== null}
        onOpenChange={(open) => {
          if (!open) setDetail(null)
        }}
        title={
          detail
            ? `${t(detail.test_label)} · ${detail.model_display || detail.model}`
            : ''
        }
        description={detail ? `${detail.group} · ${detail.model}` : ''}
        contentClassName='sm:max-w-3xl'
        footer={
          <Button variant='outline' onClick={() => setDetail(null)}>
            {t('Close')}
          </Button>
        }
      >
        {detail ? (
          <div className='space-y-3 text-sm'>
            <div className='flex flex-wrap items-center gap-2'>
              <Badge variant={statusVariant(detail)}>
                {detail.status === 'done'
                  ? detail.result?.passed
                    ? t('Passed')
                    : t('Not passed')
                  : detail.status === 'failed'
                    ? t('Failed')
                    : t('Queued / running')}
              </Badge>
              <span className='text-muted-foreground text-xs'>
                {t('Cost')}: {detail.cost_display || '—'}
              </span>
              {detail.result?.duration_ms ? (
                <span className='text-muted-foreground text-xs'>
                  {t('Duration')}: {detail.result.duration_ms} ms
                </span>
              ) : null}
            </div>
            {detail.error ? (
              <p className='text-destructive'>{detail.error}</p>
            ) : null}
            {detail.result?.summary ? (
              <p>{detail.result.summary}</p>
            ) : null}
            {detail.result?.code_checks?.length ? (
              <ul className='list-disc pl-5 text-xs'>
                {detail.result.code_checks.map((check) => (
                  <li key={check.label}>
                    {t(check.label)}: {check.found ? t('found') : t('missing')}
                  </li>
                ))}
              </ul>
            ) : null}
            {detail.result?.tool_name ? (
              <p className='text-xs'>
                {t('Tool call')}: {detail.result.tool_name}{' '}
                {detail.result.tool_args}
              </p>
            ) : null}
            {detail.result?.code ? (
              <p className='text-muted-foreground font-mono text-xs break-all'>
                {t('Verification code')}: {detail.result.code}
              </p>
            ) : null}
            {detail.result?.reply_preview ? (
              <pre className='bg-muted max-h-48 overflow-auto rounded-md p-2 text-xs whitespace-pre-wrap'>
                {detail.result.reply_preview}
              </pre>
            ) : null}
            {detail.test_type === 'iq' && detail.render_url ? (
              <div className='overflow-hidden rounded-md border bg-white'>
                <iframe
                  title={`${t('IQ test')} #${detail.id}`}
                  src={detail.render_url}
                  sandbox=''
                  className='h-[480px] w-full'
                />
              </div>
            ) : null}
            {detail.result?.usage ? (
              <p className='text-muted-foreground text-xs'>
                {t('Token usage')}: {t('Input')} {detail.result.usage.prompt_tokens}{' '}
                · {t('Output')} {detail.result.usage.completion_tokens} ·{' '}
                {t('Total')} {detail.result.usage.total_tokens}
              </p>
            ) : null}
          </div>
        ) : null}
      </Dialog>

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
                'The test result and its votes are removed permanently. This cannot be undone.'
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
              onClick={() => void handleDelete()}
            >
              {deleting ? t('Deleting...') : t('Delete')}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  )
}