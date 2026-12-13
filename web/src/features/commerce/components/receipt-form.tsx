import { zodResolver } from '@hookform/resolvers/zod'
import { useMutation } from '@tanstack/react-query'
import dayjs from 'dayjs'
import { Save } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { useForm } from 'react-hook-form'
import { useTranslation } from 'react-i18next'

import { Dialog } from '@/components/dialog'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'

import { receiptSchema, saveReceipt, type ReceiptForm } from '../lib/receipt'

export function ReceiptFormDialog(props: {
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
  const form = useForm<ReceiptForm>({
    resolver: zodResolver(receiptSchema),
    defaultValues: {
      method: 'wechat',
      received: dayjs().format('YYYY-MM-DDTHH:mm'),
      note: '',
      amount: '',
    },
  })
  const save = useMutation({
    mutationFn: (data: ReceiptForm) => saveReceipt(data, submission, file),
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
      title={t('Record receipt')}
      description={t(
        'Only record payments outside the order system. Wallet balances stay unchanged.'
      )}
      contentClassName='sm:max-w-md'
    >
      <form
        onSubmit={form.handleSubmit((data) => {
          if (!invalid) save.mutate(data)
        })}
        noValidate
      >
        <fieldset disabled={save.isPending} className='grid min-w-0 gap-4'>
          <div className='grid gap-2'>
            <Label htmlFor='receipt-amount'>{t('Amount (CNY)')}</Label>
            <Input
              id='receipt-amount'
              inputMode='decimal'
              placeholder='0.00'
              aria-invalid={!!errors.amount}
              {...form.register('amount')}
            />
            {errors.amount && (
              <p role='alert' className='text-destructive text-xs'>
                {t('Enter 0.01 to 99,999,999.99 with at most two decimals.')}
              </p>
            )}
          </div>
          <fieldset className='flex flex-wrap gap-2'>
            <legend className='mb-2 text-sm font-medium'>
              {t('Payment method')}
            </legend>
            {(['wechat', 'alipay', 'other'] as const).map((m, i) => (
              <Button
                key={m}
                type='button'
                variant={method === m ? 'default' : 'outline'}
                aria-pressed={method === m}
                onClick={() => form.setValue('method', m)}
              >
                {[t('WeChat Pay'), t('Alipay'), t('Other')][i]}
              </Button>
            ))}
          </fieldset>
          <div className='grid gap-2'>
            <Label htmlFor='receipt-date'>{t('Received at')}</Label>
            <Input
              id='receipt-date'
              type='datetime-local'
              aria-invalid={!!errors.received}
              {...form.register('received')}
            />
            {errors.received && (
              <p role='alert' className='text-destructive text-xs'>
                {t('Enter a valid time in the past.')}
              </p>
            )}
          </div>
          <div className='grid gap-2'>
            <Label htmlFor='receipt-note'>{t('Note')}</Label>
            <Input
              id='receipt-note'
              maxLength={300}
              {...form.register('note')}
            />
          </div>
          <div className='grid gap-2'>
            <Label htmlFor='receipt-image'>
              {t('Payment screenshot')} · PNG / JPEG ≤ 5 MB
            </Label>
            <Input
              ref={input}
              id='receipt-image'
              type='file'
              accept='image/png,image/jpeg'
              aria-invalid={invalid}
              onChange={(e) => {
                const picked = e.target.files?.[0]
                const bad =
                  !!picked &&
                  (!['image/jpeg', 'image/png'].includes(picked.type) ||
                    !picked.size ||
                    picked.size > 5242880)
                setInvalid(bad)
                setFile(bad ? undefined : picked)
              }}
            />
            {invalid && (
              <p role='alert' className='text-destructive text-xs'>
                {t('Invalid receipt image')}
              </p>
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
