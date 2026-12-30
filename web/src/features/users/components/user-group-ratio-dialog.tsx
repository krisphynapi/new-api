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
import { Pencil, Percent, Plus, Trash2 } from 'lucide-react'
import { useCallback, useEffect, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { ConfirmDialog } from '@/components/confirm-dialog'
import { Dialog } from '@/components/dialog'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import {
  NativeSelect,
  NativeSelectOption,
} from '@/components/ui/native-select'
import { Switch } from '@/components/ui/switch'
import { hasPermission } from '@/lib/admin-permissions'
import { handleServerError } from '@/lib/handle-server-error'
import { useAuthStore } from '@/stores/auth-store'

import {
  deleteUserGroupRatioOverride,
  getUserGroupRatioOverrides,
  saveUserGroupRatioOverride,
} from '../api'
import type {
  UserGroupRatioOverride,
  UserGroupRatioOverrideListData,
} from '../types'

interface UserGroupRatioDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  user: {
    id: number
    username: string
    group?: string
  } | null
}

function isExpired(override: UserGroupRatioOverride) {
  if (!override.expires_at) return false
  const timestamp = new Date(override.expires_at).getTime()
  return Number.isFinite(timestamp) && timestamp <= Date.now()
}

function formatRatio(ratio: number) {
  if (!Number.isFinite(ratio)) return '-'
  return Number(ratio.toFixed(6)).toString()
}

function formatDateTime(value?: string | null) {
  if (!value) return ''
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return ''
  return date.toLocaleString()
}

function toDateTimeLocalValue(value?: string | null) {
  if (!value) return ''
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return ''
  const pad = (part: number) => String(part).padStart(2, '0')
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`
}

export function UserGroupRatioDialog(props: UserGroupRatioDialogProps) {
  const { t } = useTranslation()
  const currentUser = useAuthStore((state) => state.auth.user)
  const canWrite = hasPermission(currentUser, 'group', 'write')

  const [loading, setLoading] = useState(false)
  const [saving, setSaving] = useState(false)
  const [data, setData] = useState<UserGroupRatioOverrideListData | null>(null)
  const [editingId, setEditingId] = useState<number | null>(null)
  const [groupName, setGroupName] = useState('')
  const [ratio, setRatio] = useState('')
  const [enabled, setEnabled] = useState(true)
  const [expiresAt, setExpiresAt] = useState('')
  const [note, setNote] = useState('')
  const [deleteTarget, setDeleteTarget] = useState<UserGroupRatioOverride | null>(
    null
  )

  const groupRatios = useMemo(
    () => data?.group_ratios ?? {},
    [data?.group_ratios]
  )
  const groupNames = useMemo(
    () =>
      Object.keys(groupRatios).sort((a, b) =>
        a.localeCompare(b, ['zh-CN', 'en'])
      ),
    [groupRatios]
  )
  const currentUserGroup = data?.user.group || props.user?.group || ''
  let saveButtonLabel = t('Save rule')
  if (saving) saveButtonLabel = t('Saving...')
  else if (editingId) saveButtonLabel = t('Save changes')

  const resetForm = useCallback(() => {
    setEditingId(null)
    setGroupName('')
    setRatio('')
    setEnabled(true)
    setExpiresAt('')
    setNote('')
  }, [])

  const loadData = useCallback(async () => {
    if (!props.user?.id) return
    setLoading(true)
    try {
      const res = await getUserGroupRatioOverrides(props.user.id)
      if (res.success) {
        setData(res.data ?? null)
      } else {
        handleServerError(res, t('Failed to load group discounts'))
      }
    } catch (error) {
      handleServerError(error, t('Failed to load group discounts'))
    } finally {
      setLoading(false)
    }
  }, [props.user?.id, t])

  useEffect(() => {
    if (props.open && props.user?.id) {
      setData(null)
      resetForm()
      void loadData()
    }
  }, [props.open, props.user?.id, loadData, resetForm])

  const handleSelectGroup = (nextGroup: string) => {
    setGroupName(nextGroup)
    const existing = data?.overrides.find((item) => item.group_name === nextGroup)
    if (existing && !editingId) {
      setEditingId(existing.id)
      setRatio(formatRatio(existing.ratio))
      setEnabled(existing.enabled)
      setExpiresAt(toDateTimeLocalValue(existing.expires_at))
      setNote(existing.note || '')
      return
    }
    if (!editingId) {
      const base = groupRatios[nextGroup]
      setRatio(typeof base === 'number' ? formatRatio(base) : '')
    }
  }

  const handleEdit = (override: UserGroupRatioOverride) => {
    setEditingId(override.id)
    setGroupName(override.group_name)
    setRatio(formatRatio(override.ratio))
    setEnabled(override.enabled)
    setExpiresAt(toDateTimeLocalValue(override.expires_at))
    setNote(override.note || '')
  }

  const handleSubmit = async () => {
    if (!props.user?.id) return
    if (!groupName) {
      toast.error(t('Please select a group'))
      return
    }
    const parsedRatio = Number(ratio)
    if (
      ratio.trim() === '' ||
      !Number.isFinite(parsedRatio) ||
      parsedRatio < 0 ||
      parsedRatio > 1000
    ) {
      toast.error(t('Ratio must be between 0 and 1000'))
      return
    }
    if (note.trim().length > 255) {
      toast.error(t('Note cannot exceed 255 characters'))
      return
    }
    let expiresIso: string | null = null
    if (expiresAt) {
      const parsedDate = new Date(expiresAt)
      if (Number.isNaN(parsedDate.getTime())) {
        toast.error(t('Invalid expiration time'))
        return
      }
      expiresIso = parsedDate.toISOString()
    }

    setSaving(true)
    try {
      const res = await saveUserGroupRatioOverride({
        user_id: props.user.id,
        group_name: groupName,
        ratio: parsedRatio,
        enabled,
        expires_at: expiresIso,
        note: note.trim(),
      })
      if (res.success) {
        toast.success(t('Group discount saved'))
        resetForm()
        await loadData()
      } else {
        handleServerError(res, t('Failed to save group discount'))
      }
    } catch (error) {
      handleServerError(error, t('Failed to save group discount'))
    } finally {
      setSaving(false)
    }
  }

  const handleToggle = async (override: UserGroupRatioOverride) => {
    setSaving(true)
    try {
      const res = await saveUserGroupRatioOverride({
        user_id: override.user_id,
        group_name: override.group_name,
        ratio: override.ratio,
        enabled: !override.enabled,
        expires_at: override.expires_at,
        note: override.note || '',
      })
      if (res.success) {
        toast.success(
          !override.enabled
            ? t('Group discount enabled')
            : t('Group discount disabled')
        )
        await loadData()
      } else {
        handleServerError(res, t('Failed to update group discount'))
      }
    } catch (error) {
      handleServerError(error, t('Failed to update group discount'))
    } finally {
      setSaving(false)
    }
  }

  const handleDelete = async () => {
    if (!deleteTarget) return
    setSaving(true)
    try {
      const res = await deleteUserGroupRatioOverride(deleteTarget.id)
      if (res.success) {
        toast.success(t('Group discount deleted'))
        if (editingId === deleteTarget.id) resetForm()
        setDeleteTarget(null)
        await loadData()
      } else {
        handleServerError(res, t('Failed to delete group discount'))
      }
    } catch (error) {
      handleServerError(error, t('Failed to delete group discount'))
    } finally {
      setSaving(false)
    }
  }

  return (
    <>
      <Dialog
        open={props.open}
        onOpenChange={props.onOpenChange}
        title={t('Group Discount')}
        description={t(
          'Set a custom billing ratio for a specific group for {{username}} without changing their assigned user group.',
          { username: props.user?.username || '' }
        )}
        contentClassName='sm:max-w-2xl'
        bodyClassName='space-y-5'
        footer={
          <Button variant='outline' onClick={() => props.onOpenChange(false)}>
            {t('Close')}
          </Button>
        }
      >
        <div className='flex flex-wrap items-center gap-2 rounded-lg border bg-muted/30 px-3 py-2 text-sm'>
          <span className='text-muted-foreground'>{t('Current user group')}</span>
          <Badge variant='outline'>{currentUserGroup || '-'}</Badge>
          <span className='text-muted-foreground text-xs'>
            {t(
              'Priority: user override > user-group override > base group ratio'
            )}
          </span>
        </div>

        <section className='space-y-3'>
          <div className='flex items-center justify-between gap-2'>
            <h3 className='text-sm font-medium'>{t('Configured group discounts')}</h3>
            {loading ? (
              <span className='text-muted-foreground text-xs'>
                {t('Loading...')}
              </span>
            ) : null}
          </div>

          {data?.overrides.length ? (
            <div className='space-y-2'>
              {data.overrides.map((override) => {
                const expired = isExpired(override)
                const active = override.enabled && !expired
                const baseRatio = groupRatios[override.group_name]
                let statusLabel = t('Disabled')
                if (expired) statusLabel = t('Expired')
                else if (override.enabled) statusLabel = t('Active')
                return (
                  <div
                    key={override.id}
                    className='flex flex-wrap items-center justify-between gap-3 rounded-lg border px-3 py-2.5'
                  >
                    <div className='min-w-0 flex-1 space-y-1'>
                      <div className='flex flex-wrap items-center gap-2'>
                        <span className='font-medium'>
                          {override.group_name}
                        </span>
                        <Badge variant={active ? 'default' : 'secondary'}>
                          {statusLabel}
                        </Badge>
                      </div>
                      <div className='text-muted-foreground flex flex-wrap items-center gap-x-3 gap-y-1 text-xs'>
                        <span className='text-foreground inline-flex items-center gap-1 text-sm font-medium'>
                          <Percent className='size-3.5' />
                          {formatRatio(override.ratio)}
                        </span>
                        {typeof baseRatio === 'number' ? (
                          <span>
                            {t('Base ratio')} {formatRatio(baseRatio)}
                          </span>
                        ) : null}
                        {override.expires_at ? (
                          <span>
                            {t('Expires at')} {formatDateTime(override.expires_at)}
                          </span>
                        ) : (
                          <span>{t('No expiration')}</span>
                        )}
                        {override.note ? (
                          <span className='break-all'>
                            {t('Note')}: {override.note}
                          </span>
                        ) : null}
                      </div>
                    </div>
                    {canWrite ? (
                      <div className='flex shrink-0 items-center gap-1.5'>
                        <Switch
                          checked={override.enabled}
                          disabled={saving || expired}
                          onCheckedChange={() => void handleToggle(override)}
                          aria-label={t('Enable group discount')}
                          title={
                            expired ? t('Expired. Edit the expiration time.') : undefined
                          }
                        />
                        <Button
                          variant='ghost'
                          size='icon-sm'
                          aria-label={t('Edit')}
                          onClick={() => handleEdit(override)}
                        >
                          <Pencil />
                        </Button>
                        <Button
                          variant='ghost'
                          size='icon-sm'
                          aria-label={t('Delete')}
                          onClick={() => setDeleteTarget(override)}
                        >
                          <Trash2 />
                        </Button>
                      </div>
                    ) : null}
                  </div>
                )
              })}
            </div>
          ) : (
            <div className='text-muted-foreground rounded-lg border border-dashed px-3 py-5 text-center text-sm'>
              {loading ? t('Loading...') : t('No personal group discounts yet')}
            </div>
          )}
        </section>

        {canWrite ? (
          <section className='space-y-3 rounded-lg border p-3'>
            <div className='flex items-center justify-between gap-2'>
              <h3 className='text-sm font-medium'>
                {editingId ? t('Edit group discount') : t('Add group discount')}
              </h3>
              {editingId ? (
                <Button variant='ghost' size='sm' onClick={resetForm}>
                  {t('Cancel edit')}
                </Button>
              ) : null}
            </div>

            <div className='grid gap-3 sm:grid-cols-2'>
              <div className='space-y-1.5'>
                <Label htmlFor='user-group-ratio-group' required>
                  {t('Group')}
                </Label>
                <NativeSelect
                  id='user-group-ratio-group'
                  className='w-full'
                  value={groupName}
                  disabled={Boolean(editingId)}
                  onChange={(event) => handleSelectGroup(event.target.value)}
                >
                  <NativeSelectOption value=''>
                    {t('Please select a group')}
                  </NativeSelectOption>
                  {groupNames.map((name) => (
                    <NativeSelectOption key={name} value={name}>
                      {name} ({t('Base ratio')} {formatRatio(groupRatios[name])})
                    </NativeSelectOption>
                  ))}
                </NativeSelect>
              </div>

              <div className='space-y-1.5'>
                <Label htmlFor='user-group-ratio-value' required>
                  {t('Custom ratio')}
                </Label>
                <Input
                  id='user-group-ratio-value'
                  type='number'
                  step='0.001'
                  min={0}
                  max={1000}
                  inputMode='decimal'
                  placeholder={t('e.g. 0.11')}
                  value={ratio}
                  onChange={(event) => setRatio(event.target.value)}
                />
              </div>

              <div className='space-y-1.5'>
                <Label htmlFor='user-group-ratio-expires'>
                  {t('Expiration time (optional)')}
                </Label>
                <Input
                  id='user-group-ratio-expires'
                  type='datetime-local'
                  value={expiresAt}
                  onChange={(event) => setExpiresAt(event.target.value)}
                />
              </div>

              <div className='space-y-1.5'>
                <Label htmlFor='user-group-ratio-note'>
                  {t('Note (optional)')}
                </Label>
                <Input
                  id='user-group-ratio-note'
                  maxLength={255}
                  placeholder={t('e.g. Partner discount')}
                  value={note}
                  onChange={(event) => setNote(event.target.value)}
                />
              </div>
            </div>

            <div className='flex flex-wrap items-center justify-between gap-3'>
              <label className='flex items-center gap-2 text-sm'>
                <Switch
                  checked={enabled}
                  onCheckedChange={(checked) => setEnabled(checked)}
                />
                {t('Enable this group discount')}
              </label>
              <div className='flex flex-wrap items-center gap-2'>
                <Button onClick={() => void handleSubmit()} disabled={saving}>
                  <Plus />
                  {saveButtonLabel}
                </Button>
              </div>
            </div>
          </section>
        ) : null}
      </Dialog>

      <ConfirmDialog
        open={Boolean(deleteTarget)}
        onOpenChange={(open) => {
          if (!open) setDeleteTarget(null)
        }}
        title={t('Delete group discount')}
        desc={t(
          'Delete the custom ratio for {{username}} in "{{group}}"? It will fall back to the user-group override or base ratio.',
          {
            username: props.user?.username || '',
            group: deleteTarget?.group_name || '',
          }
        )}
        confirmText={t('Delete')}
        isLoading={saving}
        handleConfirm={() => void handleDelete()}
      />
    </>
  )
}