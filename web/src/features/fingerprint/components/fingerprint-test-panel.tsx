import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { AlertTriangle, Fingerprint, Loader2 } from 'lucide-react'
import { useEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { ConfirmDialog } from '@/components/confirm-dialog'
import { Button } from '@/components/ui/button'
import { Combobox } from '@/components/ui/combobox'

import { createFingerprintJob, getFingerprintCatalog } from '../api'
import { SHOWCASE_QUERY_KEY } from '../showcase-api'
import { generateChallenges } from '../vendor/shared/challenge-browser'
import { TestStatusPanel } from './test-status-panel'

const UPSTREAM_COST_WARNING =
  'This test sends 3 real upstream requests (about 300 numbers each plus a prompt); the cost is billed by actual usage on the selected group and channel.'

export function FingerprintTestPanel(props: { onOpenShowcase?: () => void }) {
  const { t } = useTranslation()
  const queryClient = useQueryClient()
  const statusRef = useRef<HTMLDivElement | null>(null)
  const [group, setGroup] = useState('')
  const [model, setModel] = useState('')
  const [confirmOpen, setConfirmOpen] = useState(false)

  const catalogQuery = useQuery({
    queryKey: ['fingerprint', 'catalog'],
    queryFn: getFingerprintCatalog,
    staleTime: 60_000,
  })
  const groups = catalogQuery.data ?? []
  const models = useMemo(
    () => groups.find((item) => item.group === group)?.models ?? [],
    [group, groups]
  )

  useEffect(() => {
    if (!group && groups.length > 0) setGroup(groups[0].group)
  }, [group, groups])
  useEffect(() => {
    if (models.length === 0) {
      if (model) setModel('')
      return
    }
    if (!models.includes(model)) setModel(models[0])
  }, [model, models])

  const groupOptions = groups.map((item) => ({
    value: item.group,
    label: item.group,
  }))
  const modelOptions = models.map((item) => ({ value: item, label: item }))

  const startMutation = useMutation({
    mutationFn: async () => {
      const challenges = generateChallenges(3).map((item) => ({
        id: item.id,
        prompt: item.prompt,
        expected_count: item.expected_count,
      }))
      return createFingerprintJob({
        group,
        model,
        model_display: model,
        challenges,
      })
    },
    onSuccess: () => {
      toast.success(t('Fingerprint test submitted to the server queue'), {
        description: t(
          'Follow its progress in Test status; the result appears in the showcase when finished.'
        ),
      })
      void queryClient.invalidateQueries({ queryKey: SHOWCASE_QUERY_KEY })
      window.setTimeout(() => {
        statusRef.current?.scrollIntoView({
          behavior: 'smooth',
          block: 'nearest',
        })
      }, 80)
    },
    onError: (error: unknown) => {
      toast.error(
        error instanceof Error ? error.message : t('Failed to submit test')
      )
    },
  })

  const canRun = Boolean(group && model) && !startMutation.isPending

  return (
    <div className='grid items-start gap-4 lg:grid-cols-[minmax(0,1fr)_340px]'>
      <section className='bg-card overflow-hidden rounded-lg border'>
        <div className='space-y-4 p-4 sm:p-5'>
          <div className='flex items-start gap-2.5'>
            <span className='bg-primary/10 text-primary mt-0.5 flex size-7 shrink-0 items-center justify-center rounded-md'>
              <Fingerprint className='size-3.5' />
            </span>
            <div className='min-w-0'>
              <h2 className='text-sm font-semibold'>{t('Fingerprint test')}</h2>
              <p className='text-muted-foreground mt-0.5 text-xs leading-relaxed'>
                {t(
                  'Sends 3 real numeric challenges upstream and scores the replies against the model fingerprint bank.'
                )}
              </p>
            </div>
          </div>

          <div className='grid gap-3 border-y py-3.5 sm:grid-cols-2'>
            <div className='flex flex-col gap-1.5'>
              <span className='text-muted-foreground text-xs font-medium'>
                {t('Group')}
              </span>
              <Combobox
                options={groupOptions}
                aria-label={t('Group')}
                placeholder={t('Group')}
                emptyText={t('No group found.')}
                className='h-9 w-full text-sm'
                value={group}
                onValueChange={(value) => setGroup(value ?? '')}
              />
            </div>
            <div className='flex flex-col gap-1.5'>
              <span className='text-muted-foreground text-xs font-medium'>
                {t('Model')}
              </span>
              <Combobox
                options={modelOptions}
                aria-label={t('Model')}
                placeholder={t('Model')}
                emptyText={t('No model found.')}
                className='h-9 w-full text-sm'
                value={model}
                onValueChange={(value) => setModel(value ?? '')}
              />
            </div>
          </div>

          <div className='flex items-start gap-2.5 rounded-lg border border-amber-500/25 bg-amber-500/10 px-3 py-2.5 text-xs leading-relaxed text-amber-800 dark:text-amber-300'>
            <AlertTriangle className='mt-0.5 size-4 shrink-0' />
            <p>{t(UPSTREAM_COST_WARNING)}</p>
          </div>

          <div className='flex flex-wrap items-center gap-3'>
            <Button onClick={() => setConfirmOpen(true)} disabled={!canRun}>
              {startMutation.isPending ? (
                <Loader2 className='mr-1 size-4 animate-spin' />
              ) : null}
              {t('Start fingerprint test')}
            </Button>
            <span className='text-muted-foreground text-xs'>
              {t('The test runs on the server queue and takes a few minutes')}
            </span>
          </div>
        </div>
      </section>

      <div ref={statusRef} className='lg:sticky lg:top-20'>
        <TestStatusPanel onOpenShowcase={props.onOpenShowcase} />
      </div>

      <ConfirmDialog
        open={confirmOpen}
        onOpenChange={(open) => {
          if (!startMutation.isPending) setConfirmOpen(open)
        }}
        title={t('Start fingerprint test')}
        desc={t(UPSTREAM_COST_WARNING)}
        destructive
        isLoading={startMutation.isPending}
        confirmText={t('Confirm')}
        handleConfirm={() => {
          setConfirmOpen(false)
          startMutation.mutate()
        }}
      />
    </div>
  )
}
