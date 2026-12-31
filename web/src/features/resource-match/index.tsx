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
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import {
  Archive,
  CheckCircle2,
  Clock,
  Eye,
  Handshake,
  Inbox,
  Link2,
  Loader2,
  MapPin,
  RefreshCw,
  RotateCcw,
  Search,
  Send,
  ShoppingCart,
  Store,
  type LucideIcon,
} from 'lucide-react'
import { AnimatePresence, motion } from 'motion/react'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { EmptyState } from '@/components/empty-state'
import { SectionPageLayout } from '@/components/layout'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { IconBadge } from '@/components/ui/icon-badge'
import { Input } from '@/components/ui/input'
import { Skeleton } from '@/components/ui/skeleton'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { Textarea } from '@/components/ui/textarea'
import {
  CARD_ITEM_VARIANTS,
  CARD_STAGGER_VARIANTS,
  MOTION_TRANSITION,
} from '@/lib/motion'
import { ROLE } from '@/lib/roles'
import { cn } from '@/lib/utils'
import { useAuthStore } from '@/stores/auth-store'

import {
  createResourceMatch,
  getAdminResourceMatches,
  getMyResourceMatches,
  type ResourceMatchRecord,
  type ResourceMatchRole,
  type ResourceMatchStatus,
  updateResourceMatchStatus,
  useResourceMatchUnread,
} from './api'
import {
  ResourceMatchThreadButton,
  ResourceMatchThreadDialog,
} from './components/thread-dialog'

const ROLE_META: Record<
  ResourceMatchRole,
  {
    icon: LucideIcon
    labelKey: string
    descKey: string
    contentLabelKey: string
    placeholderKey: string
    badgeClass: string
  }
> = {
  upstream: {
    icon: Store,
    labelKey: 'I am an upstream provider',
    descKey: 'I can provide resources, services or supply',
    contentLabelKey: 'What can I provide',
    placeholderKey:
      'Describe the resources, services or supply you can offer, capacity, pricing range, etc.',
    badgeClass: 'bg-emerald-500/10 text-emerald-600 dark:text-emerald-400',
  },
  downstream: {
    icon: ShoppingCart,
    labelKey: 'I am a downstream buyer',
    descKey: 'I have purchasing or resource needs',
    contentLabelKey: 'What do I need',
    placeholderKey:
      'Describe what you are looking for, expected quantity, budget range, delivery requirements, etc.',
    badgeClass: 'bg-sky-500/10 text-sky-600 dark:text-sky-400',
  },
  passerby: {
    icon: Eye,
    labelKey: 'Just a passerby',
    descKey: 'Watching, suggestions or anything else',
    contentLabelKey: 'What do I want to say',
    placeholderKey:
      'Share your suggestions, observations or anything else you want to tell us.',
    badgeClass: 'bg-amber-500/10 text-amber-600 dark:text-amber-400',
  },
}

const STATUS_META: Record<
  ResourceMatchStatus,
  { labelKey: string; badgeClass: string }
> = {
  new: {
    labelKey: 'Pending',
    badgeClass: 'bg-primary/10 text-primary',
  },
  followed: {
    labelKey: 'Followed up',
    badgeClass: 'bg-emerald-500/10 text-emerald-600 dark:text-emerald-400',
  },
  archived: {
    labelKey: 'Archived',
    badgeClass: 'bg-muted text-muted-foreground',
  },
}

function formatTime(ts: number): string {
  if (!ts) return '-'
  try {
    return new Date(ts * 1000).toLocaleString()
  } catch {
    return '-'
  }
}

/** 仅渲染经后端校验保存的 http/https 链接，避免危险协议被渲染为可点击链接。 */
function isSafeHttpUrl(url: string): boolean {
  return /^https?:\/\/[^\s]+$/i.test(url)
}

function extractErrorMessage(error: unknown, fallback: string): string {
  const err = error as { response?: { data?: { message?: string } } }
  return err?.response?.data?.message || fallback
}

function StatusBadge({ status }: { status: ResourceMatchStatus }) {
  const { t } = useTranslation()
  const meta = STATUS_META[status] ?? STATUS_META.new
  return (
    <span
      className={cn(
        'inline-flex h-5 shrink-0 items-center rounded-full px-2 text-xs font-medium whitespace-nowrap',
        meta.badgeClass
      )}
    >
      {t(meta.labelKey)}
    </span>
  )
}

function RoleBadge({ role }: { role: ResourceMatchRole }) {
  const { t } = useTranslation()
  const meta = ROLE_META[role] ?? ROLE_META.upstream
  const Icon = meta.icon
  return (
    <span
      className={cn(
        'inline-flex h-5 shrink-0 items-center gap-1 rounded-full px-2 text-xs font-medium whitespace-nowrap',
        meta.badgeClass
      )}
    >
      <Icon className='size-3' />
      {t(meta.labelKey)}
    </span>
  )
}

function RecordCard({
  record,
  showOwner = false,
  actions,
}: {
  record: ResourceMatchRecord
  showOwner?: boolean
  actions?: React.ReactNode
}) {
  const { t } = useTranslation()
  const ownerName =
    record.display_name?.trim() ||
    record.username?.trim() ||
    `#${record.user_id}`
  return (
    <motion.article
      variants={CARD_ITEM_VARIANTS}
      className='bg-card text-card-foreground min-w-0 rounded-xl border p-4 shadow-xs transition-shadow duration-200 hover:shadow-sm'
    >
      <div className='flex min-w-0 flex-wrap items-center gap-2'>
        <RoleBadge role={record.role} />
        <StatusBadge status={record.status} />
        <span className='text-muted-foreground inline-flex min-w-0 items-center gap-1 text-xs'>
          <MapPin className='size-3 shrink-0' />
          <span className='truncate'>{record.region}</span>
        </span>
        {record.anonymous ? (
          <span className='bg-muted text-muted-foreground inline-flex h-5 shrink-0 items-center rounded-full px-2 text-xs'>
            {t('Anonymous display')}
          </span>
        ) : null}
        <span className='text-muted-foreground ml-auto inline-flex shrink-0 items-center gap-1 text-xs'>
          <Clock className='size-3' />
          {formatTime(record.created_at)}
        </span>
      </div>
      {showOwner ? (
        <div className='text-muted-foreground mt-2 flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 text-xs'>
          <span className='text-foreground/80 truncate font-medium'>
            {ownerName}
          </span>
          {record.username ? (
            <span className='truncate'>@{record.username}</span>
          ) : null}
          <span>UID {record.user_id}</span>
        </div>
      ) : null}
      {record.resource_url ? (
        <div className='mt-3 min-w-0'>
          {isSafeHttpUrl(record.resource_url) ? (
            <a
              href={record.resource_url}
              target='_blank'
              rel='noopener noreferrer nofollow'
              className='text-primary inline-flex max-w-full items-start gap-1 text-sm break-all underline-offset-4 hover:underline'
            >
              <Link2 className='mt-0.5 size-3.5 shrink-0' />
              <span className='min-w-0 break-all'>{record.resource_url}</span>
            </a>
          ) : (
            <span className='text-muted-foreground inline-flex max-w-full items-start gap-1 text-sm break-all'>
              <Link2 className='mt-0.5 size-3.5 shrink-0' />
              <span className='min-w-0 break-all'>{record.resource_url}</span>
            </span>
          )}
        </div>
      ) : null}
      <p className='text-foreground mt-3 text-sm leading-relaxed break-words whitespace-pre-wrap'>
        {record.content}
      </p>
      {actions ? (
        <div className='mt-3 flex flex-wrap items-center gap-2 border-t pt-3'>
          {actions}
        </div>
      ) : null}
    </motion.article>
  )
}

function ResourceMatchForm() {
  const { t } = useTranslation()
  const queryClient = useQueryClient()
  const [role, setRole] = useState<ResourceMatchRole>('upstream')
  const [region, setRegion] = useState('')
  const [resourceUrl, setResourceUrl] = useState('')
  const [content, setContent] = useState('')
  const [anonymous, setAnonymous] = useState(false)
  const [errors, setErrors] = useState<{
    region?: string
    resourceUrl?: string
    content?: string
  }>({})
  const [submitting, setSubmitting] = useState(false)
  const [lastSubmittedId, setLastSubmittedId] = useState<number | null>(null)

  const meta = ROLE_META[role]

  const validateUrl = (raw: string): string | undefined => {
    const value = raw.trim()
    if (!value) return undefined
    if (value.length > 500 || /\s/.test(value)) {
      return t('Please enter a valid http(s) URL')
    }
    try {
      const parsed = new URL(value)
      if (
        (parsed.protocol === 'http:' || parsed.protocol === 'https:') &&
        parsed.hostname
      ) {
        return undefined
      }
    } catch {
      // fallthrough
    }
    return t('Please enter a valid http(s) URL')
  }

  const handleSubmit = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (submitting) return
    const nextErrors: typeof errors = {}
    if (!region.trim()) nextErrors.region = t('Please enter your region')
    if (!content.trim()) nextErrors.content = t('Please fill in this field')
    const urlError = validateUrl(resourceUrl)
    if (urlError) nextErrors.resourceUrl = urlError
    setErrors(nextErrors)
    if (Object.keys(nextErrors).length > 0) return

    setSubmitting(true)
    try {
      const res = await createResourceMatch({
        role,
        region: region.trim(),
        resource_url: resourceUrl.trim(),
        content: content.trim(),
        anonymous,
      })
      if (res?.success) {
        toast.success(t('Submitted successfully'))
        setLastSubmittedId(res.data?.id ?? -1)
        setContent('')
        setResourceUrl('')
        setErrors({})
        queryClient.invalidateQueries({ queryKey: ['resource-match'] })
      } else {
        toast.error(res?.message || t('Submission failed'))
      }
    } catch (error: unknown) {
      toast.error(extractErrorMessage(error, t('Submission failed')))
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <motion.form
      onSubmit={handleSubmit}
      noValidate
      variants={CARD_STAGGER_VARIANTS}
      initial='initial'
      animate='animate'
      className='bg-card text-card-foreground min-w-0 space-y-5 rounded-xl border p-4 shadow-xs sm:p-5'
    >
      <motion.div variants={CARD_ITEM_VARIANTS} className='min-w-0 space-y-2'>
        <div className='text-sm font-medium'>{t('Select your identity')}</div>
        <div
          role='radiogroup'
          aria-label={t('Select your identity')}
          className='grid min-w-0 grid-cols-1 gap-2 sm:grid-cols-3'
        >
          {(Object.keys(ROLE_META) as ResourceMatchRole[]).map((key) => {
            const item = ROLE_META[key]
            const Icon = item.icon
            const selected = role === key
            return (
              <button
                key={key}
                type='button'
                role='radio'
                aria-checked={selected}
                onClick={() => setRole(key)}
                className={cn(
                  'flex min-w-0 items-start gap-3 rounded-xl border p-3 text-left transition-all duration-200 outline-none',
                  'focus-visible:ring-ring/60 focus-visible:ring-2 active:scale-[0.99]',
                  selected
                    ? 'border-primary bg-primary/10 shadow-sm'
                    : 'border-border bg-card/60 hover:border-primary/40 hover:bg-muted/40'
                )}
              >
                <span
                  className={cn(
                    'flex size-8 shrink-0 items-center justify-center rounded-lg transition-colors',
                    selected
                      ? 'bg-primary text-primary-foreground'
                      : 'bg-muted text-muted-foreground'
                  )}
                >
                  <Icon className='size-4' />
                </span>
                <span className='min-w-0'>
                  <span className='block text-sm font-medium'>
                    {t(item.labelKey)}
                  </span>
                  <span className='text-muted-foreground mt-0.5 block text-xs leading-snug break-words'>
                    {t(item.descKey)}
                  </span>
                </span>
              </button>
            )
          })}
        </div>
      </motion.div>

      <motion.div
        variants={CARD_ITEM_VARIANTS}
        className='grid min-w-0 grid-cols-1 gap-4 sm:grid-cols-2'
      >
        <div className='min-w-0 space-y-1.5'>
          <label
            htmlFor='resource-match-region'
            className='text-sm font-medium'
          >
            {t('Region')} <span className='text-destructive'>*</span>
          </label>
          <Input
            id='resource-match-region'
            value={region}
            maxLength={64}
            onChange={(e) => {
              setRegion(e.target.value)
              if (errors.region) setErrors((p) => ({ ...p, region: undefined }))
            }}
            placeholder={t('e.g. Hong Kong, Singapore, Global')}
            aria-invalid={Boolean(errors.region)}
            aria-describedby={
              errors.region ? 'resource-match-region-error' : undefined
            }
          />
          {errors.region ? (
            <p
              id='resource-match-region-error'
              className='text-destructive text-xs'
            >
              {errors.region}
            </p>
          ) : null}
        </div>
        <div className='min-w-0 space-y-1.5'>
          <label htmlFor='resource-match-url' className='text-sm font-medium'>
            {t('Resource URL')}{' '}
            <span className='text-muted-foreground text-xs font-normal'>
              ({t('Optional')})
            </span>
          </label>
          <Input
            id='resource-match-url'
            type='url'
            inputMode='url'
            autoComplete='url'
            value={resourceUrl}
            maxLength={500}
            onChange={(e) => {
              setResourceUrl(e.target.value)
              if (errors.resourceUrl) {
                setErrors((p) => ({ ...p, resourceUrl: undefined }))
              }
            }}
            onBlur={() => {
              const err = validateUrl(resourceUrl)
              if (err) setErrors((p) => ({ ...p, resourceUrl: err }))
            }}
            placeholder='https://example.com'
            aria-invalid={Boolean(errors.resourceUrl)}
            aria-describedby={
              errors.resourceUrl ? 'resource-match-url-error' : undefined
            }
          />
          {errors.resourceUrl ? (
            <p
              id='resource-match-url-error'
              className='text-destructive text-xs'
            >
              {errors.resourceUrl}
            </p>
          ) : null}
        </div>
      </motion.div>

      <motion.div variants={CARD_ITEM_VARIANTS} className='min-w-0 space-y-1.5'>
        <label htmlFor='resource-match-content' className='text-sm font-medium'>
          {t(meta.contentLabelKey)} <span className='text-destructive'>*</span>
        </label>
        <Textarea
          id='resource-match-content'
          value={content}
          maxLength={2000}
          rows={6}
          onChange={(e) => {
            setContent(e.target.value)
            if (errors.content) setErrors((p) => ({ ...p, content: undefined }))
          }}
          placeholder={t(meta.placeholderKey)}
          className='min-h-32 resize-y'
          aria-invalid={Boolean(errors.content)}
          aria-describedby={
            errors.content ? 'resource-match-content-error' : undefined
          }
        />
        <div className='flex min-w-0 items-start justify-between gap-2'>
          {errors.content ? (
            <p
              id='resource-match-content-error'
              className='text-destructive text-xs'
            >
              {errors.content}
            </p>
          ) : (
            <span />
          )}
          <span className='text-muted-foreground shrink-0 text-xs'>
            {content.length}/2000
          </span>
        </div>
      </motion.div>

      <motion.div
        variants={CARD_ITEM_VARIANTS}
        className='flex min-w-0 items-start gap-2'
      >
        <input
          id='resource-match-anonymous'
          type='checkbox'
          checked={anonymous}
          onChange={(e) => setAnonymous(e.target.checked)}
          className='accent-primary mt-0.5 size-4 shrink-0 rounded'
        />
        <label
          htmlFor='resource-match-anonymous'
          className='min-w-0 text-sm leading-snug'
        >
          {t('Anonymous display on the public record')}
          <span className='text-muted-foreground mt-0.5 block text-xs'>
            {t(
              'Your submission is always linked to your account for follow-up.'
            )}
          </span>
        </label>
      </motion.div>

      <AnimatePresence initial={false}>
        {lastSubmittedId !== null ? (
          <motion.div
            key='resource-match-success'
            role='status'
            initial={{ opacity: 0, y: -4 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -4 }}
            transition={MOTION_TRANSITION.fast}
            className='flex items-start gap-2 rounded-lg border border-emerald-500/30 bg-emerald-500/10 p-3 text-sm text-emerald-700 dark:text-emerald-300'
          >
            <CheckCircle2 className='mt-0.5 size-4 shrink-0' />
            <span className='min-w-0 break-words'>
              {t('Received. We will review your submission and follow up.')}
            </span>
          </motion.div>
        ) : null}
      </AnimatePresence>

      <motion.div
        variants={CARD_ITEM_VARIANTS}
        className='flex min-w-0 flex-wrap items-center justify-between gap-2'
      >
        <span className='text-muted-foreground min-w-0 text-xs'>
          {t('Do not include phone numbers or other sensitive personal data.')}
        </span>
        <Button
          type='submit'
          disabled={submitting}
          className='w-full transition-transform duration-150 active:scale-[0.98] sm:w-auto'
        >
          {submitting ? (
            <Loader2 className='mr-1 size-4 animate-spin' />
          ) : (
            <Send className='mr-1 size-4' />
          )}
          {submitting ? t('Submitting...') : t('Submit')}
        </Button>
      </motion.div>
    </motion.form>
  )
}

function CountBadge({ value }: { value: number }) {
  if (value <= 0) return null
  return (
    <Badge className='h-4 min-w-4 px-1 text-[10px] tabular-nums'>
      {value > 99 ? '99+' : value}
    </Badge>
  )
}

function MySubmissions() {
  const { t } = useTranslation()
  const queryClient = useQueryClient()
  const [threadId, setThreadId] = useState<number | null>(null)
  const query = useQuery({
    queryKey: ['resource-match', 'mine'],
    queryFn: getMyResourceMatches,
    staleTime: 15_000,
  })
  const items = query.data ?? []

  let listContent: React.ReactNode
  if (query.isLoading) {
    listContent = (
      <div className='space-y-2'>
        <Skeleton className='h-24 w-full' />
        <Skeleton className='h-24 w-full' />
      </div>
    )
  } else if (items.length === 0) {
    listContent = (
      <EmptyState
        icon={Inbox}
        title={t('No submissions yet')}
        description={t(
          'Your resource match submissions will appear here after you submit them.'
        )}
      />
    )
  } else {
    listContent = (
      <motion.div
        className='space-y-3'
        variants={CARD_STAGGER_VARIANTS}
        initial='initial'
        animate='animate'
      >
        {items.map((record) => (
          <RecordCard
            key={record.id}
            record={record}
            actions={
              <ResourceMatchThreadButton
                unread={record.user_unread ?? 0}
                count={record.message_count ?? 0}
                onClick={() => setThreadId(record.id)}
              />
            }
          />
        ))}
      </motion.div>
    )
  }

  return (
    <section className='min-w-0 space-y-3'>
      <div className='flex min-w-0 items-center justify-between gap-2'>
        <h2 className='text-sm font-semibold'>{t('My submissions')}</h2>
        <Button
          variant='ghost'
          size='sm'
          onClick={() => query.refetch()}
          disabled={query.isFetching}
          aria-label={t('Refresh')}
        >
          <RefreshCw
            className={cn('size-3.5', query.isFetching && 'animate-spin')}
          />
        </Button>
      </div>
      {listContent}
      <ResourceMatchThreadDialog
        matchId={threadId}
        viewer='user'
        onClose={() => setThreadId(null)}
        onChanged={() =>
          queryClient.invalidateQueries({ queryKey: ['resource-match'] })
        }
      />
    </section>
  )
}

const STATUS_FILTERS: Array<{
  value: '' | ResourceMatchStatus
  labelKey: string
}> = [
  { value: '', labelKey: 'All' },
  { value: 'new', labelKey: 'Pending' },
  { value: 'followed', labelKey: 'Followed up' },
  { value: 'archived', labelKey: 'Archived' },
]

function AdminPanel() {
  const { t } = useTranslation()
  const queryClient = useQueryClient()
  const [statusFilter, setStatusFilter] = useState<'' | ResourceMatchStatus>('')
  const [keywordInput, setKeywordInput] = useState('')
  const [keyword, setKeyword] = useState('')
  const [page, setPage] = useState(1)
  const [updatingId, setUpdatingId] = useState<number | null>(null)
  const [threadId, setThreadId] = useState<number | null>(null)

  const query = useQuery({
    queryKey: ['resource-match', 'admin', statusFilter, keyword, page],
    queryFn: () =>
      getAdminResourceMatches({
        status: statusFilter || undefined,
        keyword: keyword || undefined,
        page,
        pageSize: 50,
      }),
    staleTime: 10_000,
  })
  const data = query.data
  const items = data?.items ?? []
  const counts = data?.counts ?? {}
  const total = data?.total ?? 0
  const pageSize = data?.page_size ?? 50
  const totalPages = Math.max(1, Math.ceil(total / pageSize))

  const updateMutation = useMutation({
    mutationFn: ({ id, status }: { id: number; status: ResourceMatchStatus }) =>
      updateResourceMatchStatus(id, status),
    onSuccess: (res) => {
      if (res?.success) {
        toast.success(t('Status updated'))
        queryClient.invalidateQueries({ queryKey: ['resource-match'] })
      } else {
        toast.error(res?.message || t('Operation failed'))
      }
    },
    onError: (error: unknown) => {
      toast.error(extractErrorMessage(error, t('Operation failed')))
    },
  })

  const handleUpdate = async (id: number, status: ResourceMatchStatus) => {
    if (updatingId !== null) return
    setUpdatingId(id)
    try {
      await updateMutation.mutateAsync({ id, status })
    } finally {
      setUpdatingId(null)
    }
  }

  let adminListContent: React.ReactNode
  if (query.isLoading) {
    adminListContent = (
      <div className='space-y-2'>
        <Skeleton className='h-28 w-full' />
        <Skeleton className='h-28 w-full' />
      </div>
    )
  } else if (items.length === 0) {
    adminListContent = (
      <EmptyState
        icon={Handshake}
        title={t('No resource match submissions')}
        description={t(
          'Submissions from users will appear here for review and follow-up.'
        )}
      />
    )
  } else {
    adminListContent = (
      <motion.div
        className='space-y-3'
        variants={CARD_STAGGER_VARIANTS}
        initial='initial'
        animate='animate'
      >
        {items.map((record) => {
          const busy = updatingId === record.id
          return (
            <RecordCard
              key={record.id}
              record={record}
              showOwner
              actions={
                <>
                  <ResourceMatchThreadButton
                    unread={record.admin_unread ?? 0}
                    count={record.message_count ?? 0}
                    onClick={() => setThreadId(record.id)}
                  />
                  {record.status !== 'followed' ? (
                    <Button
                      size='sm'
                      variant='outline'
                      disabled={busy}
                      onClick={() => handleUpdate(record.id, 'followed')}
                      className='active:scale-[0.98]'
                    >
                      {busy ? (
                        <Loader2 className='mr-1 size-3.5 animate-spin' />
                      ) : (
                        <CheckCircle2 className='mr-1 size-3.5' />
                      )}
                      {t('Mark as followed up')}
                    </Button>
                  ) : null}
                  {record.status !== 'archived' ? (
                    <Button
                      size='sm'
                      variant='outline'
                      disabled={busy}
                      onClick={() => handleUpdate(record.id, 'archived')}
                      className='active:scale-[0.98]'
                    >
                      <Archive className='mr-1 size-3.5' />
                      {t('Archive')}
                    </Button>
                  ) : null}
                  {record.status !== 'new' ? (
                    <Button
                      size='sm'
                      variant='ghost'
                      disabled={busy}
                      onClick={() => handleUpdate(record.id, 'new')}
                      className='active:scale-[0.98]'
                    >
                      <RotateCcw className='mr-1 size-3.5' />
                      {t('Restore to pending')}
                    </Button>
                  ) : null}
                </>
              }
            />
          )
        })}
      </motion.div>
    )
  }

  const stats: Array<{ labelKey: string; value: number; cls: string }> = [
    { labelKey: 'Total submissions', value: counts.total ?? 0, cls: '' },
    {
      labelKey: 'Pending',
      value: counts.new ?? 0,
      cls: 'text-primary',
    },
    {
      labelKey: 'Followed up',
      value: counts.followed ?? 0,
      cls: 'text-emerald-600 dark:text-emerald-400',
    },
    {
      labelKey: 'Archived',
      value: counts.archived ?? 0,
      cls: 'text-muted-foreground',
    },
  ]

  return (
    <div className='min-w-0 space-y-4'>
      <motion.div
        variants={CARD_STAGGER_VARIANTS}
        initial='initial'
        animate='animate'
        className='grid min-w-0 grid-cols-2 gap-2 sm:grid-cols-4'
      >
        {stats.map((stat) => (
          <motion.div
            key={stat.labelKey}
            variants={CARD_ITEM_VARIANTS}
            className='bg-card min-w-0 rounded-xl border p-3'
          >
            <div className='text-muted-foreground truncate text-xs'>
              {t(stat.labelKey)}
            </div>
            <div className={cn('mt-1 text-xl font-semibold', stat.cls)}>
              {stat.value}
            </div>
          </motion.div>
        ))}
      </motion.div>

      <div className='flex min-w-0 flex-col gap-2 sm:flex-row sm:items-center sm:justify-between'>
        <div className='flex min-w-0 flex-wrap items-center gap-1.5'>
          {STATUS_FILTERS.map((filter) => {
            const active = statusFilter === filter.value
            return (
              <button
                key={filter.value || 'all'}
                type='button'
                onClick={() => {
                  setStatusFilter(filter.value)
                  setPage(1)
                }}
                aria-pressed={active}
                className={cn(
                  'inline-flex h-8 items-center gap-1 rounded-lg border px-2.5 text-sm transition-colors outline-none',
                  'focus-visible:ring-ring/60 focus-visible:ring-2 active:scale-[0.98]',
                  active
                    ? 'border-primary bg-primary/10 text-foreground font-medium'
                    : 'border-border text-muted-foreground hover:bg-muted/50'
                )}
              >
                {t(filter.labelKey)}
                {filter.value ? (
                  <span className='text-muted-foreground text-xs'>
                    {counts[filter.value] ?? 0}
                  </span>
                ) : null}
              </button>
            )
          })}
        </div>
        <form
          className='flex min-w-0 items-center gap-2'
          onSubmit={(e) => {
            e.preventDefault()
            setKeyword(keywordInput.trim())
            setPage(1)
          }}
        >
          <div className='relative min-w-0 flex-1 sm:w-56'>
            <Search className='text-muted-foreground pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2' />
            <Input
              value={keywordInput}
              onChange={(e) => setKeywordInput(e.target.value)}
              placeholder={t('Search content, URL or region')}
              maxLength={60}
              className='pl-8'
              aria-label={t('Search content, URL or region')}
            />
          </div>
          <Button type='submit' variant='outline' size='sm'>
            {t('Search')}
          </Button>
          <Button
            type='button'
            variant='ghost'
            size='sm'
            onClick={() => query.refetch()}
            disabled={query.isFetching}
            aria-label={t('Refresh')}
          >
            <RefreshCw
              className={cn('size-3.5', query.isFetching && 'animate-spin')}
            />
          </Button>
        </form>
      </div>

      {adminListContent}

      <ResourceMatchThreadDialog
        matchId={threadId}
        viewer='admin'
        onClose={() => setThreadId(null)}
        onChanged={() =>
          queryClient.invalidateQueries({ queryKey: ['resource-match'] })
        }
      />

      {totalPages > 1 ? (
        <div className='flex items-center justify-end gap-2'>
          <Button
            variant='outline'
            size='sm'
            disabled={page <= 1}
            onClick={() => setPage((p) => Math.max(1, p - 1))}
          >
            {t('Previous')}
          </Button>
          <span className='text-muted-foreground text-xs'>
            {page} / {totalPages}
          </span>
          <Button
            variant='outline'
            size='sm'
            disabled={page >= totalPages}
            onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
          >
            {t('Next')}
          </Button>
        </div>
      ) : null}
    </div>
  )
}

/** 资源对接：用户提交上下游/路人资源信息；管理员可查看并更新处理状态。 */
export function ResourceMatchPage() {
  const { t } = useTranslation()
  const currentUser = useAuthStore((state) => state.auth.user)
  const isAdmin = (currentUser?.role ?? ROLE.GUEST) >= ROLE.ADMIN
  const [tab, setTab] = useState<'submit' | 'manage'>('submit')
  const unread = useResourceMatchUnread(Boolean(currentUser))

  const submitView = (
    <motion.div
      className='grid min-w-0 grid-cols-1 gap-5 lg:grid-cols-[minmax(0,1.15fr)_minmax(0,1fr)]'
      variants={CARD_STAGGER_VARIANTS}
      initial='initial'
      animate='animate'
    >
      <ResourceMatchForm />
      <MySubmissions />
    </motion.div>
  )

  return (
    <SectionPageLayout>
      <SectionPageLayout.Title>{t('Resource Match')}</SectionPageLayout.Title>
      <SectionPageLayout.Actions>
        <IconBadge className='size-9'>
          <Handshake className='size-4' />
        </IconBadge>
      </SectionPageLayout.Actions>
      <SectionPageLayout.Content>
        <p className='text-muted-foreground mb-4 max-w-3xl text-sm leading-relaxed'>
          {t(
            'Connect upstream suppliers and downstream demand. Tell us who you are and what you can offer or need.'
          )}
        </p>
        {isAdmin ? (
          <Tabs
            value={tab}
            onValueChange={(value) => setTab(value as 'submit' | 'manage')}
          >
            <TabsList>
              <TabsTrigger value='submit'>
                {t('Submit')}
                <CountBadge value={unread.data?.user ?? 0} />
              </TabsTrigger>
              <TabsTrigger value='manage'>
                {t('Match management')}
                <CountBadge value={unread.data?.admin ?? 0} />
              </TabsTrigger>
            </TabsList>
            <TabsContent value='submit' className='mt-4'>
              <AnimatePresence mode='wait' initial={false}>
                <motion.div
                  key='submit'
                  initial={{ opacity: 0, y: 4 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: -4 }}
                  transition={MOTION_TRANSITION.fast}
                >
                  {submitView}
                </motion.div>
              </AnimatePresence>
            </TabsContent>
            <TabsContent value='manage' className='mt-4'>
              <AnimatePresence mode='wait' initial={false}>
                <motion.div
                  key='manage'
                  initial={{ opacity: 0, y: 4 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: -4 }}
                  transition={MOTION_TRANSITION.fast}
                >
                  <AdminPanel />
                </motion.div>
              </AnimatePresence>
            </TabsContent>
          </Tabs>
        ) : (
          submitView
        )}
      </SectionPageLayout.Content>
    </SectionPageLayout>
  )
}
