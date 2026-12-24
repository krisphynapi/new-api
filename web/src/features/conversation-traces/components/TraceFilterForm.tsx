import { zodResolver } from '@hookform/resolvers/zod'
import { useForm } from 'react-hook-form'
import { useTranslation } from 'react-i18next'
import { z } from 'zod'

import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'

import type { TraceFilters } from '../api'

const filterSchema = z.object({
  model: z.string().trim(),
  group: z.string().trim(),
  user_id: z
    .string()
    .trim()
    .regex(/^(?:[1-9][0-9]{0,15})?$/),
  protocol: z.string().trim(),
})

const emptyFilters = { model: '', group: '', user_id: '', protocol: '' }

type TraceFilterFormProps = { onApply: (filters: TraceFilters) => void }

export function TraceFilterForm(props: TraceFilterFormProps) {
  const { t } = useTranslation()
  const form = useForm({
    defaultValues: emptyFilters,
    resolver: zodResolver(filterSchema),
  })
  const userIDError = form.formState.errors.user_id

  return (
    <form
      className='space-y-3'
      onSubmit={form.handleSubmit((values) => {
        props.onApply({
          model: values.model || undefined,
          group: values.group || undefined,
          user_id: values.user_id || undefined,
          protocol: values.protocol || undefined,
        })
      })}
    >
      <div className='grid gap-3 sm:grid-cols-2 lg:grid-cols-4'>
        <div className='space-y-1.5'>
          <Label htmlFor='trace-filter-model'>{t('Model')}</Label>
          <Input id='trace-filter-model' {...form.register('model')} />
        </div>
        <div className='space-y-1.5'>
          <Label htmlFor='trace-filter-group'>{t('Group')}</Label>
          <Input id='trace-filter-group' {...form.register('group')} />
        </div>
        <div className='space-y-1.5'>
          <Label htmlFor='trace-filter-user'>{t('User ID')}</Label>
          <Input
            id='trace-filter-user'
            inputMode='numeric'
            aria-invalid={Boolean(userIDError)}
            aria-describedby={
              userIDError ? 'trace-filter-user-error' : undefined
            }
            {...form.register('user_id')}
          />
          {userIDError && (
            <p
              id='trace-filter-user-error'
              className='text-destructive text-sm'
            >
              {t('Enter a valid user ID')}
            </p>
          )}
        </div>
        <div className='space-y-1.5'>
          <Label htmlFor='trace-filter-protocol'>{t('Protocol')}</Label>
          <Input id='trace-filter-protocol' {...form.register('protocol')} />
        </div>
      </div>
      <div className='flex flex-wrap gap-2'>
        <Button size='sm' type='submit'>
          {t('Apply filters')}
        </Button>
        <Button
          size='sm'
          type='button'
          variant='outline'
          onClick={() => {
            form.reset()
            props.onApply({})
          }}
        >
          {t('Clear filters')}
        </Button>
      </div>
    </form>
  )
}
