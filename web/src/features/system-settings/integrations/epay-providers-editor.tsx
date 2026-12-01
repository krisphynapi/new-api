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
import { Pencil, Plus, Trash2 } from 'lucide-react'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'

import { Button } from '@/components/ui/button'

import { EpayProviderDialog } from './epay-provider-dialog'
import { parseEpayProviders, type EpayProviderRow } from './epay-providers-util'

type EpayProvidersEditorProps = {
  value: string
  onChange: (value: string) => void
}

export function EpayProvidersEditor({
  value,
  onChange,
}: EpayProvidersEditorProps) {
  const { t } = useTranslation()
  const rows = parseEpayProviders(value)
  const [dialogOpen, setDialogOpen] = useState(false)
  const [editData, setEditData] = useState<EpayProviderRow | null>(null)

  const commit = (next: EpayProviderRow[]) => {
    onChange(JSON.stringify(next, null, 2))
  }

  const handleSave = (row: EpayProviderRow) => {
    if (editData) {
      commit(rows.map((item) => (item.id === editData.id ? row : item)))
    } else {
      commit([...rows, row])
    }
  }

  const handleDelete = (id: string) => {
    commit(rows.filter((item) => item.id !== id))
  }

  return (
    <div className='space-y-2'>
      <div className='flex items-center justify-between gap-2'>
        <p className='text-muted-foreground text-xs'>
          {t(
            'Optional. Add more Epay accounts here, then bind each payment method to one of them. Leave the list empty to keep using the single account above.'
          )}
        </p>
        <Button
          type='button'
          variant='outline'
          size='sm'
          className='shrink-0'
          onClick={() => {
            setEditData(null)
            setDialogOpen(true)
          }}
        >
          <Plus className='mr-1 size-3.5' />
          {t('Add payment account')}
        </Button>
      </div>

      {rows.length === 0 ? (
        <p className='text-muted-foreground rounded-md border border-dashed p-3 text-xs'>
          {t('No extra payment accounts yet.')}
        </p>
      ) : (
        <div className='divide-y rounded-lg border'>
          {rows.map((row) => (
            <div
              key={row.id}
              className='flex items-center justify-between gap-3 p-3'
            >
              <div className='min-w-0'>
                <div className='flex items-center gap-2'>
                  <span className='truncate text-sm font-medium'>
                    {row.name || row.id}
                  </span>
                  <span
                    className={`rounded px-1.5 py-0.5 text-[10px] ${
                      row.enabled
                        ? 'bg-emerald-500/10 text-emerald-600'
                        : 'bg-muted text-muted-foreground'
                    }`}
                  >
                    {row.enabled ? t('Enabled') : t('Disabled')}
                  </span>
                </div>
                <div className='text-muted-foreground truncate text-xs'>
                  {row.address}
                </div>
                <div className='text-muted-foreground text-[11px]'>
                  PID: {row.pid}
                </div>
              </div>
              <div className='flex shrink-0 items-center gap-1'>
                <Button
                  type='button'
                  variant='ghost'
                  size='icon'
                  className='size-7'
                  onClick={() => {
                    setEditData(row)
                    setDialogOpen(true)
                  }}
                  aria-label={t('Edit')}
                >
                  <Pencil className='size-3.5' />
                </Button>
                <Button
                  type='button'
                  variant='ghost'
                  size='icon'
                  className='text-destructive size-7'
                  onClick={() => handleDelete(row.id)}
                  aria-label={t('Delete')}
                >
                  <Trash2 className='size-3.5' />
                </Button>
              </div>
            </div>
          ))}
        </div>
      )}

      <EpayProviderDialog
        open={dialogOpen}
        onOpenChange={setDialogOpen}
        onSave={handleSave}
        editData={editData}
      />
    </div>
  )
}
