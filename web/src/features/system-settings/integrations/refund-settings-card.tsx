import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Switch } from '@/components/ui/switch'
import { useSystemOptions } from '@/features/system-settings/hooks/use-system-options'
import { useUpdateOption } from '@/features/system-settings/hooks/use-update-option'

export function RefundSettingsCard() {
  const { t } = useTranslation()
  const optionsQuery = useSystemOptions()
  const options = optionsQuery.data?.data as Record<string, unknown> | undefined
  const updateOption = useUpdateOption()
  const [enabled, setEnabled] = useState(false)
  const [ratio, setRatio] = useState('80')
  const [deadline, setDeadline] = useState('30')
  const [notice, setNotice] = useState('')
  const [allowManual, setAllowManual] = useState(false)

  useEffect(() => {
    if (!options) return
    setEnabled(options['refund_setting.enabled'] === true || options['refund_setting.enabled'] === 'true')
    setRatio(String(options['refund_setting.ratio_basis_points'] ?? 8000))
    setDeadline(String(options['refund_setting.deadline_days'] ?? 30))
    setNotice(String(options['refund_setting.notice'] ?? ''))
    setAllowManual(options['refund_setting.allow_manual_topups'] === true || options['refund_setting.allow_manual_topups'] === 'true')
  }, [options])

  const save = async () => {
    const basisPoints = Math.max(0, Math.min(10000, Math.round(Number(ratio) * 100)))
    const days = Math.max(1, Math.round(Number(deadline) || 30))
    try {
      await Promise.all([
        updateOption.mutateAsync({ key: 'refund_setting.enabled', value: enabled }),
        updateOption.mutateAsync({ key: 'refund_setting.ratio_basis_points', value: basisPoints }),
        updateOption.mutateAsync({ key: 'refund_setting.deadline_days', value: days }),
        updateOption.mutateAsync({ key: 'refund_setting.notice', value: notice }),
        updateOption.mutateAsync({ key: 'refund_setting.allow_manual_topups', value: allowManual }),
      ])
      toast.success(t('Saved'))
    } catch {
      toast.error(t('Save failed'))
    }
  }

  return (
    <Card className='space-y-4 p-4'>
      <div className='flex items-center justify-between'>
        <div>
          <div className='text-sm font-semibold'>{t('Refund requests')}</div>
          <p className='text-muted-foreground text-xs'>
            {t('Users can apply for a refund on real recharge orders. No automatic payment is performed.')}
          </p>
        </div>
        <Switch checked={enabled} onCheckedChange={setEnabled} />
      </div>
      <div className='grid gap-3 sm:grid-cols-3'>
        <div className='space-y-1'>
          <Label>{t('Refundable percentage')}</Label>
          <Input value={ratio} onChange={(e) => setRatio(e.target.value)} />
        </div>
        <div className='space-y-1'>
          <Label>{t('Refund deadline (days)')}</Label>
          <Input value={deadline} onChange={(e) => setDeadline(e.target.value)} />
        </div>
        <div className='space-y-1'>
          <Label>{t('Notice')}</Label>
          <Input value={notice} onChange={(e) => setNotice(e.target.value)} />
        </div>
      </div>
      <div className='flex items-center justify-between'>
        <Label>{t('Allow manually completed top-ups')}</Label>
        <Switch checked={allowManual} onCheckedChange={setAllowManual} />
      </div>
      <Button size='sm' onClick={save} disabled={updateOption.isPending}>
        {t('Save')}
      </Button>
    </Card>
  )
}
