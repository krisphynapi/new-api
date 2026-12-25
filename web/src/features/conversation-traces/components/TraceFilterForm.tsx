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
  getTraceFilterOptions,
  traceFilterOptionsKey,
  type TraceFilters,
} from '../api'

const countPattern = /^(?:[0-9]{1,9})?$/
const filterSchema = z.object({
  model: z.string().trim(),
  group: z.string().trim(),
  user_id: z
    .string()
    .trim()
    .regex(/^(?:[1-9][0-9]{0,15})?$/),
  protocol: z.string().trim(),
  min_turns: z.string().trim().regex(countPattern),
  min_tool_calls: z.string().trim().regex(countPattern),
})

const emptyFilters = {
  model: '',
  group: '',
  user_id: '',
  protocol: '',
  min_turns: '',
  min_tool_calls: '',
}
const optionFields = ['model', 'group', 'user_id', 'protocol'] as const
const countFields = ['min_turns', 'min_tool_calls'] as const

function textOption(value: string) {
  return { value, label: value }
}

type TraceFilterFormProps = { onApply: (filters: TraceFilters) => void }

export function TraceFilterForm(props: TraceFilterFormProps) {
  const { t } = useTranslation()
  const form = useForm({
    defaultValues: emptyFilters,
    resolver: zodResolver(filterSchema),
  })
  const [requested, setRequested] = useState(false)
  const history = useQuery({
    queryKey: traceFilterOptionsKey,
    queryFn: getTraceFilterOptions,
    enabled: requested,
    retry: false,
  })
  const manual = history.isError && !history.data
  const labels = {
    model: t('Model'),
    group: t('Group'),
    user_id: manual ? t('User ID') : t('User'),
    protocol: t('Protocol'),
    min_turns: t('Minimum turns'),
    min_tool_calls: t('Minimum tool calls'),
  }
  const options = useMemo(
    () => ({
      model: history.data?.models?.map(textOption) ?? [],
      group: history.data?.groups?.map(textOption) ?? [],
      protocol: history.data?.protocols?.map(textOption) ?? [],
      user_id:
        history.data?.users?.map(({ id, username }) => ({
          value: String(id),
          label: username ? `${username} (#${id})` : `#${id}`,
        })) ?? [],
    }),
    [history.data]
  )

  return (
    <form
      aria-label={t('Filter conversations')}
      className='space-y-3'
      onSubmit={form.handleSubmit((values) => {
        props.onApply({
          model: values.model || undefined,
          group: values.group || undefined,
          user_id: values.user_id || undefined,
          protocol: values.protocol || undefined,
          min_turns: values.min_turns || undefined,
          min_tool_calls: values.min_tool_calls || undefined,
        })
      })}
    >
      <FieldGroup
        className='grid gap-3 sm:grid-cols-2 lg:grid-cols-4'
        onFocusCapture={() => setRequested(true)}
      >
        {optionFields.map((name) => {
          const id = `trace-filter-${name}`
          const error = form.formState.errors[name]
          return (
            <Field key={name} className='min-w-0' data-invalid={Boolean(error)}>
              <FieldLabel htmlFor={id}>{labels[name]}</FieldLabel>
              {manual ? (
                <Input
                  id={id}
                  inputMode={name === 'user_id' ? 'numeric' : 'text'}
                  aria-invalid={Boolean(error)}
                  aria-describedby={error ? `${id}-error` : undefined}
                  {...form.register(name)}
                />
              ) : (
                <Controller
                  control={form.control}
                  name={name}
                  render={({ field }) => (
                    <Combobox
                      id={id}
                      aria-label={labels[name]}
                      placeholder={
                        name === 'user_id'
                          ? t('Filter by name or ID...')
                          : t('All')
                      }
                      emptyText={
                        history.isPending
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
              )}
              {error && (
                <FieldError id={`${id}-error`}>
                  {t('Enter a valid user ID')}
                </FieldError>
              )}
            </Field>
          )
        })}
        {countFields.map((name) => {
          const id = `trace-filter-${name}`
          const error = form.formState.errors[name]
          return (
            <Field key={name} className='min-w-0' data-invalid={Boolean(error)}>
              <FieldLabel htmlFor={id}>{labels[name]}</FieldLabel>
              <Input
                id={id}
                type='number'
                min={0}
                step={1}
                inputMode='numeric'
                placeholder={t('Any')}
                aria-invalid={Boolean(error)}
                aria-describedby={error ? `${id}-error` : undefined}
                {...form.register(name)}
              />
              {error && (
                <FieldError id={`${id}-error`}>
                  {t('Enter a non-negative whole number')}
                </FieldError>
              )}
            </Field>
          )
        })}
      </FieldGroup>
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
