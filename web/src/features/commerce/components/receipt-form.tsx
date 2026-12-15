import { zodResolver } from '@hookform/resolvers/zod'
import { useMutation } from '@tanstack/react-query'
import { Save } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { useForm } from 'react-hook-form'
import { useTranslation } from 'react-i18next'

import { Dialog } from '@/components/dialog'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Textarea } from '@/components/ui/textarea'

import {
  receiptSchema,
  saveReceipt,
  type ReceiptForm,
  type Entry,
  shanghai,
  monthOf,
  localTime,
} from '../lib/receipt'

export function ReceiptFormDialog(props: {
  month: string
  entry?: Entry
  costs: boolean
  direction?: 'income' | 'expense'
  opening: number
  close: () => void
  saved: () => void
}) {
  const { t } = useTranslation()
  const [submission] = useState(() => crypto.randomUUID())
  const input = useRef<HTMLInputElement>(null)
  const [file, setFile] = useState<File>()
  const [preview, setPreview] = useState('')
  const [invalid, setInvalid] = useState(false)
  useEffect(() => {
    if (!file) {
      setPreview('')
      return
    }
    const url = URL.createObjectURL(file)
    setPreview(url)
    return () => URL.revokeObjectURL(url)
  }, [file])
  const [removed, setRemoved] = useState(false)
  const entry = props.entry?.voided ? undefined : props.entry
  const kind = entry?.kind
  const initialDate =
    props.month === monthOf() ? shanghai() : `${props.month}-01T00:00`
  function pick(picked?: File) {
    const bad =
      !!picked &&
      (!['image/jpeg', 'image/png'].includes(picked.type) ||
        !picked.size ||
        picked.size > 5242880)
    setInvalid(bad)
    setFile(bad ? undefined : picked)
  }
  let methodDefault: ReceiptForm['method'] =
    props.direction === 'expense' ? 'upstream' : 'wechat'
  if (kind && kind !== 'cost' && kind !== 'epay') methodDefault = kind
  const earliest = shanghai(props.opening)
  const dateDefault = entry
    ? shanghai(entry.occurred_at)
    : shanghai(Math.max(props.opening, localTime(initialDate)))
  const form = useForm<ReceiptForm>({
    resolver: zodResolver(receiptSchema),
    defaultValues: {
      method: props.costs ? 'cost' : methodDefault,
      received: props.costs ? `${props.month}-01T00:00` : dateDefault,
      note: entry?.note ?? '',
      amount: entry ? (entry.amount_fen / 100).toFixed(2) : '',
      server: entry ? (entry.server_fen / 100).toFixed(2) : '',
    },
  })
  const save = useMutation({
    mutationFn: (data: ReceiptForm) =>
      saveReceipt(data, submission, props.entry?.id, file, removed),
    onSuccess: props.saved,
  })
  const errors = form.formState.errors
  const method = form.watch('method')
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !save.isPending) props.close()
      }}
      title={
        props.costs
          ? `${t('Monthly costs')} · ${props.month}`
          : t('Ledger entry')
      }
      contentClassName='sm:max-w-md'
    >
      <form
        onPaste={(event) => {
          const pasted = event.clipboardData.files[0]
          if (pasted) {
            event.preventDefault()
            if (input.current) input.current.value = ''
            pick(pasted)
          }
        }}
        onSubmit={form.handleSubmit((data) => {
          if (!props.costs && localTime(data.received) < props.opening) {
            form.setError('received', { type: 'min' })
            return
          }
          if (!invalid) save.mutate(data)
        })}
        noValidate
      >
        <fieldset disabled={save.isPending} className='grid min-w-0 gap-4'>
          <div className='grid gap-2'>
            <Label htmlFor='receipt-amount'>
              {props.costs ? t('Upstream costs') : t('Amount (CNY)')}
            </Label>
            <Input
              id='receipt-amount'
              inputMode='decimal'
              placeholder='0.00'
              className={
                props.costs
                  ? undefined
                  : 'h-14 text-3xl font-semibold tabular-nums'
              }
              aria-invalid={!!errors.amount}
              {...form.register('amount')}
            />
            {errors.amount && (
              <p role='alert' className='text-destructive text-xs'>
                {props.costs
                  ? t('Invalid amount')
                  : t('Enter 0.01 to 99,999,999.99 with at most two decimals.')}
              </p>
            )}
          </div>
          {props.costs ? (
            <div className='grid gap-2'>
              <Label htmlFor='ledger-server'>{t('Server costs')}</Label>
              <Input
                id='ledger-server'
                inputMode='decimal'
                placeholder='0.00'
                aria-invalid={!!errors.server}
                {...form.register('server')}
              />
              {errors.server && <p role='alert'>{t('Invalid amount')}</p>}
            </div>
          ) : (
            <>
              <fieldset className='flex flex-wrap gap-2'>
                <legend className='mb-2 text-sm font-medium'>
                  {t('Category')}
                </legend>
                {(props.direction === 'expense'
                  ? ([
                      'upstream',
                      'server',
                      'promotion',
                      'refund',
                      'fee',
                      'other_expense',
                    ] as const)
                  : (['wechat', 'alipay', 'other'] as const)
                ).map((m) => {
                  const labels: Record<ReceiptForm['method'], string> = {
                    wechat: t('WeChat Pay'),
                    alipay: t('Alipay'),
                    other: t('Other'),
                    refund: t('Refund'),
                    fee: t('Processing fee'),
                    upstream: t('Upstream costs'),
                    server: t('Server costs'),
                    promotion: t('Promotional expenses'),
                    other_expense: t('Other expense'),
                    cost: t('Monthly costs'),
                  }
                  return (
                    <Button
                      key={m}
                      type='button'
                      variant={method === m ? 'default' : 'outline'}
                      aria-pressed={method === m}
                      className='min-h-11'
                      onClick={() =>
                        form.setValue('method', m, { shouldValidate: true })
                      }
                    >
                      {labels[m]}
                    </Button>
                  )
                })}
              </fieldset>
              <div className='grid gap-2'>
                <Label htmlFor='receipt-date'>{t('Transaction time')}</Label>
                <Input
                  id='receipt-date'
                  type='datetime-local'
                  step={1}
                  min={earliest}
                  max={shanghai()}
                  aria-invalid={!!errors.received}
                  {...form.register('received')}
                />
                {errors.received && (
                  <p role='alert' className='text-destructive text-xs'>
                    {errors.received.type === 'min'
                      ? `${t('Ledger opened')} · ${earliest.replace('T', ' ')} UTC+8`
                      : t('Enter a valid time in the past.')}
                  </p>
                )}
              </div>
            </>
          )}
          <div className='grid gap-2'>
            <Label htmlFor='receipt-note'>{t('Note')}</Label>
            <Textarea
              id='receipt-note'
              maxLength={300}
              rows={3}
              {...form.register('note')}
            />
          </div>
          <div className='grid gap-2'>
            <Label htmlFor='receipt-image'>
              {t('Payment screenshot')} · PNG / JPEG ≤ 5 MB · {t('Paste image')}
            </Label>
            <Input
              ref={input}
              id='receipt-image'
              type='file'
              accept='image/png,image/jpeg'
              aria-invalid={invalid}
              onChange={(e) => pick(e.target.files?.[0])}
            />
            {invalid && (
              <p role='alert' className='text-destructive text-xs'>
                {t('Invalid receipt image')}
              </p>
            )}
            {entry?.has_image && !preview && !removed && (
              <Button
                type='button'
                variant='outline'
                onClick={() => setRemoved(true)}
              >
                {t('Remove image')}
              </Button>
            )}
            {preview && (
              <div className='flex items-center justify-between'>
                <img
                  alt={t('Payment screenshot')}
                  src={preview}
                  className='max-h-32 max-w-1/2 object-contain'
                />
                <Button
                  variant='ghost'
                  type='button'
                  onClick={() => {
                    setFile(undefined)
                    if (input.current) input.current.value = ''
                  }}
                >
                  {t('Remove')}
                </Button>
              </div>
            )}
          </div>
          <div className='flex justify-end gap-2'>
            <Button type='button' variant='outline' onClick={props.close}>
              {t('Cancel')}
            </Button>
            <Button type='submit' disabled={save.isPending || invalid}>
              <Save />
              {t('Save')}
            </Button>
          </div>
        </fieldset>
      </form>
    </Dialog>
  )
}
