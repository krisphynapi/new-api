/*
Copyright (C) 2023-2026 QuantumNous

This program is free software: you can redistribute it and/or modify
it under the terms of the GNU Affero General Public License as published by
the Free Software Foundation, either version 3 of the License, or
(at your option) any later version.

This program is distributed in the hope that it will be useful,
but WITHOUT ANY WARRANTY; without even the implied warranty of
MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE. See the
GNU Affero General Public License for more details.

You should have received a copy of the GNU Affero General Public License
along with this program. If not, see <https://www.gnu.org/licenses/>.

For commercial licensing, please contact support@quantumnous.com
*/
import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'

import { Dialog } from '@/components/dialog'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'

import { newEpayProviderId, type EpayProviderRow } from './epay-providers-util'

type EpayProviderDialogProps = {
  open: boolean
  onOpenChange: (open: boolean) => void
  onSave: (row: EpayProviderRow) => void
  editData?: EpayProviderRow | null
}

export function EpayProviderDialog({
  open,
  onOpenChange,
  onSave,
  editData,
}: EpayProviderDialogProps) {
  const { t } = useTranslation()
  const [name, setName] = useState('')
  const [address, setAddress] = useState('')
  const [pid, setPid] = useState('')
  const [key, setKey] = useState('')
  const [enabled, setEnabled] = useState(true)

  useEffect(() => {
    if (!open) return
    setName(editData?.name ?? '')
    setAddress(editData?.address ?? '')
    setPid(editData?.pid ?? '')
    setKey(editData?.key ?? '')
    setEnabled(editData?.enabled ?? true)
  }, [open, editData])

  const canSave =
    name.trim() !== '' &&
    address.trim() !== '' &&
    pid.trim() !== '' &&
    key.trim() !== ''

  const handleSave = () => {
    if (!canSave) return
    onSave({
      id: editData?.id || newEpayProviderId(),
      name: name.trim(),
      address: address.trim().replace(/\/+$/, ''),
      pid: pid.trim(),
      key: key.trim(),
      enabled,
    })
    onOpenChange(false)
  }

  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title={editData ? t('Edit payment account') : t('Add payment account')}
      description={t(
        'Configure an Epay account. Payment methods can then be bound to it.'
      )}
      contentClassName='sm:max-w-[520px]'
      contentHeight='auto'
      bodyClassName='space-y-3'
      footer={
        <>
          <Button variant='outline' onClick={() => onOpenChange(false)}>
            {t('Cancel')}
          </Button>
          <Button onClick={handleSave} disabled={!canSave}>
            {editData ? t('Update') : t('Add')}
          </Button>
        </>
      }
    >
      <div className='space-y-1.5'>
        <Label className='text-xs'>{t('Name')}</Label>
        <Input
          value={name}
          onChange={(e) => setName(e.target.value)}
          placeholder={t('Display name, e.g., WeChat backup')}
        />
      </div>
      <div className='space-y-1.5'>
        <Label className='text-xs'>{t('Gateway address, e.g., https://pay.example.com')}</Label>
        <Input
          value={address}
          onChange={(e) => setAddress(e.target.value)}
          placeholder='https://pay.example.com'
        />
      </div>
      <div className='grid gap-3 sm:grid-cols-2'>
        <div className='space-y-1.5'>
          <Label className='text-xs'>{t('Merchant ID (PID)')}</Label>
          <Input
            value={pid}
            onChange={(e) => setPid(e.target.value)}
            placeholder='1001'
          />
        </div>
        <div className='space-y-1.5'>
          <Label className='text-xs'>{t('Merchant key')}</Label>
          <Input
            type='password'
            value={key}
            onChange={(e) => setKey(e.target.value)}
          />
        </div>
      </div>
      <label className='flex cursor-pointer items-center gap-2 text-sm'>
        <Checkbox
          checked={enabled}
          onCheckedChange={(checked) => setEnabled(checked === true)}
        />
        {t('Enabled')}
      </label>
    </Dialog>
  )
}
