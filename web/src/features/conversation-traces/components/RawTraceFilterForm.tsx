import { zodResolver } from '@hookform/resolvers/zod'
import { useQuery } from '@tanstack/react-query'
import { useMemo, useState } from 'react'
import { Controller, useForm } from 'react-hook-form'
import { useTranslation } from 'react-i18next'
import { z } from 'zod'

import { Button } from '@/components/ui/button'
import { Combobox } from '@/components/ui/combobox'
import {
  Field,
  FieldError,
  FieldGroup,
  FieldLabel,
} from '@/components/ui/field'
import { Input } from '@/components/ui/input'

import {
  getRawTraceFilterOptions,
  type RawTraceFilters,
  traceFilterOptionsKey,
} from '../api'

const filterSchema = z.object({
  model: z.string().trim(),
  protocol: z.string().trim(),
  channel: z.string().trim(),
  status_code: z
    .string()
    .trim()
    .regex(/^(?:[1-5][0-9]{2})?$/),
})
const emptyFilters = { model: '', protocol: '', channel: '', status_code: '' }

function option(value: string) {
  return { value, label: value }
}

export function RawTraceFilterForm(props: {
  onApply: (filters: RawTraceFilters) => void
}) {
  const { t } = useTranslation()
  const form = useForm({
    defaultValues: emptyFilters,
    resolver: zodResolver(filterSchema),
  })
  const [requested, setRequested] = useState(false)
  const optionsQuery = useQuery({
    queryKey: [...traceFilterOptionsKey, 'raw'],
    queryFn: getRawTraceFilterOptions,
    enabled: requested,
    retry: false,
  })
  const options = useMemo(
    () => ({
      model: optionsQuery.data?.models?.map(option) ?? [],
      protocol: optionsQuery.data?.protocols?.map(option) ?? [],
      channel: optionsQuery.data?.channels?.map(option) ?? [],
    }),
    [optionsQuery.data]
  )
  const labels = {
    model: t('Model'),
    protocol: t('Protocol'),
    channel: t('Channel'),
  }

  return (
    <form
      aria-label={t('Filter raw gateway logs')}
      className='space-y-3'
      onSubmit={form.handleSubmit((values) => {
        props.onApply({
          model: values.model || undefined,
          protocol: values.protocol || undefined,
          channel: values.channel || undefined,
          status_code: values.status_code || undefined,
        })
      })}
    >
      <FieldGroup
        className='grid gap-3 sm:grid-cols-2 lg:grid-cols-4'
        onFocusCapture={() => setRequested(true)}
      >
        {(['model', 'protocol', 'channel'] as const).map((name) => {
          const id = `raw-trace-filter-${name}`
          return (
            <Field key={name} className='min-w-0'>
              <FieldLabel htmlFor={id}>{labels[name]}</FieldLabel>
              <Controller
                control={form.control}
                name={name}
                render={({ field }) => (
                  <Combobox
                    id={id}
                    aria-label={labels[name]}
                    placeholder={t('All')}
                    emptyText={
                      optionsQuery.isPending
                        ? t('Loading...')
                        : t('No results found')
                    }
                    options={
                      field.value
                        ? [{ value: '', label: t('All') }, ...options[name]]
                        : options[name]
                    }
                    value={field.value}
                    onValueChange={field.onChange}
                    onBlur={field.onBlur}
                    ref={field.ref}
                  />
                )}
              />
            </Field>
          )
        })}
        <Field data-invalid={Boolean(form.formState.errors.status_code)}>
          <FieldLabel htmlFor='raw-trace-filter-status'>
            {t('HTTP status')}
          </FieldLabel>
          <Input
            id='raw-trace-filter-status'
            type='number'
            min={100}
            max={599}
            step={1}
            inputMode='numeric'
            placeholder={t('Any')}
            aria-invalid={Boolean(form.formState.errors.status_code)}
            {...form.register('status_code')}
          />
          {form.formState.errors.status_code && (
            <FieldError>{t('Enter a valid HTTP status code')}</FieldError>
          )}
        </Field>
      </FieldGroup>
      <div className='flex flex-wrap justify-end gap-2'>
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
