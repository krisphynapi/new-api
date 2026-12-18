/*
Copyright (C) 2023-2026 QuantumNous
GNU Affero General Public License v3.0+
*/
import {
  KeyRound,
  KeyRound as KeysIcon,
  Layers,
  Package,
  RefreshCw,
  ShieldCheck,
  Trash2,
  Pencil,
  Plus,
} from 'lucide-react'
import { useCallback, useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from '@/components/ui/sheet'
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'

import {
  changeUpstreamPassword,
  deleteUpstreamKey,
  getUpstreamGroups,
  getUpstreamModels,
  getUpstreamProfile,
  getUpstreamUsage,
  listUpstreamKeys,
  updateUpstreamKey,
  type UpstreamAccountDetail,
  type UpstreamAccountProfile,
  type UpstreamGroup,
  type UpstreamKey,
  type UpstreamModelEntry,
} from './api'
import { UpstreamKeyDialog } from './key-dialog'

type Props = {
  open: boolean
  onOpenChange: (open: boolean) => void
  account: UpstreamAccountDetail
  onChanged: () => void
}

function typeLabel(type: string): string {
  switch (type) {
    case 'newapi':
      return 'New API'
    case 'oneapi':
      return 'OneAPI (New API compatible)'
    case 'sub2api':
      return 'Sub2API'
    case 'aggregator':
      return 'Aggregator (鱼鱼 API / ShareLLM)'
    default:
      return type
  }
}

function displayValue(v: unknown): string {
  if (v == null) return '—'
  if (typeof v === 'object') return JSON.stringify(v)
  return String(v)
}

export function UpstreamManageDrawer({ open, onOpenChange, account, onChanged }: Props) {
  const { t } = useTranslation()
  const [profile, setProfile] = useState<UpstreamAccountProfile | null>(null)
  const [keys, setKeys] = useState<UpstreamKey[]>([])
  const [groups, setGroups] = useState<UpstreamGroup[]>([])
  const [models, setModels] = useState<UpstreamModelEntry[]>([])
  const [usage, setUsage] = useState<unknown>(null)
  const [loading, setLoading] = useState(false)
  const [keyDialogOpen, setKeyDialogOpen] = useState(false)
  const [editingKey, setEditingKey] = useState<UpstreamKey | null>(null)
  const [oldPassword, setOldPassword] = useState('')
  const [newPassword, setNewPassword] = useState('')
  const [changingPassword, setChangingPassword] = useState(false)

  const refresh = useCallback(async () => {
    setLoading(true)
    try {
      const [profileRes, keysRes, groupsRes, modelsRes, usageRes] = await Promise.all([
        getUpstreamProfile(account.id),
        listUpstreamKeys(account.id),
        getUpstreamGroups(account.id),
        getUpstreamModels(account.id),
        getUpstreamUsage(account.id),
      ])
      if (profileRes.success) setProfile(profileRes.data ?? null)
      if (keysRes.success) setKeys(keysRes.data ?? [])
      if (groupsRes.success) setGroups(groupsRes.data ?? [])
      if (modelsRes.success) setModels(modelsRes.data ?? [])
      if (usageRes.success) setUsage(usageRes.data ?? null)
    } catch {
      toast.error(t('Failed to load upstream data'))
    } finally {
      setLoading(false)
    }
  }, [account.id])

  useEffect(() => {
    if (open) void refresh()
  }, [open, refresh])

  async function handleToggleKey(key: UpstreamKey) {
    const next = key.status === 'active' ? 'inactive' : 'active'
    const res = await updateUpstreamKey(account.id, key.id, { status: next })
    if (!res.success) {
      toast.error(res.message || t('Save failed'))
      return
    }
    toast.success(t('Saved'))
    void refresh()
  }

  async function handleDeleteKey(key: UpstreamKey) {
    const res = await deleteUpstreamKey(account.id, key.id)
    if (!res.success) {
      toast.error(res.message || t('Delete failed'))
      return
    }
    toast.success(t('Deleted'))
    void refresh()
  }

  async function handleChangePassword() {
    if (!oldPassword || !newPassword) {
      toast.error(t('Please fill the current and new password'))
      return
    }
    setChangingPassword(true)
    try {
      const res = await changeUpstreamPassword(account.id, {
        old_password: oldPassword,
        new_password: newPassword,
      })
      if (!res.success) {
        toast.error(res.message || t('Password change failed'))
        return
      }
      toast.success(t('Password updated'))
      setOldPassword('')
      setNewPassword('')
      onChanged()
    } finally {
      setChangingPassword(false)
    }
  }

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent side='right' className='sm:max-w-4xl'>
        <SheetHeader>
          <SheetTitle className='flex items-center gap-2'>
            <KeyRound className='size-5' />
            {account.name || account.username}
          </SheetTitle>
          <SheetDescription>
            {account.base_url} · {t(typeLabel(account.upstream_type))}
          </SheetDescription>
        </SheetHeader>

        <Tabs defaultValue='overview' className='mt-4 flex h-full flex-col'>
          <TabsList>
            <TabsTrigger value='overview'>{t('Overview')}</TabsTrigger>
            <TabsTrigger value='keys'>
              <KeysIcon className='size-3.5' /> {t('Keys')}
            </TabsTrigger>
            <TabsTrigger value='groups'>
              <Layers className='size-3.5' /> {t('Groups')}
            </TabsTrigger>
            <TabsTrigger value='models'>
              <Package className='size-3.5' /> {t('Models')}
            </TabsTrigger>
            <TabsTrigger value='usage'>{t('Usage')}</TabsTrigger>
          </TabsList>

          <TabsContent value='overview' className='mt-4 space-y-4'>
            <div className='grid gap-3 sm:grid-cols-2 lg:grid-cols-3'>
              <InfoCard label={t('Account')} value={profile?.username ?? account.username} />
              <InfoCard label={t('Email')} value={displayValue(profile?.email)} />
              <InfoCard label={t('Group')} value={displayValue(profile?.group)} />
              <InfoCard label={t('Balance')} value={displayValue(profile?.balance)} />
              <InfoCard label={t('Used Quota')} value={displayValue(profile?.used_quota)} />
              <InfoCard label={t('Frozen Balance')} value={displayValue(profile?.frozen_balance)} />
              <InfoCard label={t('Total Recharged')} value={displayValue(profile?.total_recharged)} />
              <InfoCard label={t('Request Count')} value={displayValue(profile?.request_count)} />
            </div>

            <div className='space-y-3 rounded-lg border p-4'>
              <div className='flex items-center gap-2'>
                <ShieldCheck className='size-4 text-muted-foreground' />
                <span className='text-sm font-medium'>{t('Change Password')}</span>
              </div>
              <div className='grid gap-3 sm:grid-cols-2'>
                <div className='space-y-1'>
                  <Label className='text-xs'>{t('Current Password')}</Label>
                  <Input
                    type='password'
                    autoComplete='current-password'
                    value={oldPassword}
                    onChange={(e) => setOldPassword(e.target.value)}
                  />
                </div>
                <div className='space-y-1'>
                  <Label className='text-xs'>{t('New Password')}</Label>
                  <Input
                    type='password'
                    autoComplete='new-password'
                    value={newPassword}
                    onChange={(e) => setNewPassword(e.target.value)}
                  />
                </div>
              </div>
              <Button size='sm' variant='secondary' onClick={handleChangePassword} disabled={changingPassword}>
                {changingPassword ? <RefreshCw className='size-4 animate-spin' /> : <ShieldCheck className='size-4' />}
                {t('Update Password')}
              </Button>
            </div>
          </TabsContent>

          <TabsContent value='keys' className='mt-4'>
            <div className='mb-3 flex items-center justify-between'>
              <span className='text-sm text-muted-foreground'>
                {t('{count} keys', { count: keys.length })}
              </span>
              <Button
                size='sm'
                onClick={() => {
                  setEditingKey(null)
                  setKeyDialogOpen(true)
                }}
              >
                <Plus className='size-4' /> {t('Create Key')}
              </Button>
            </div>
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>{t('Name')}</TableHead>
                  <TableHead>{t('Key')}</TableHead>
                  <TableHead>{t('Group')}</TableHead>
                  <TableHead>{t('Status')}</TableHead>
                  <TableHead>{t('Quota')}</TableHead>
                  <TableHead>{t('Expires')}</TableHead>
                  <TableHead className='text-right'>{t('Actions')}</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {keys.map((key) => (
                  <TableRow key={key.id}>
                    <TableCell>{key.name}</TableCell>
                    <TableCell className='max-w-40 truncate font-mono text-xs'>
                      {key.key || '—'}
                    </TableCell>
                    <TableCell>{key.group_name || displayValue(key.group_id)}</TableCell>
                    <TableCell>
                      <Badge variant={key.status === 'active' ? 'secondary' : 'outline'}>
                        {t(key.status)}
                      </Badge>
                    </TableCell>
                    <TableCell>
                      {key.unlimited_quota ? t('Unlimited') : displayValue(key.quota)}
                    </TableCell>
                    <TableCell>{displayValue(key.expires_at)}</TableCell>
                    <TableCell className='text-right'>
                      <div className='flex justify-end gap-1'>
                        <Button
                          size='icon'
                          variant='ghost'
                          aria-label={t('Edit')}
                          onClick={() => {
                            setEditingKey(key)
                            setKeyDialogOpen(true)
                          }}
                        >
                          <Pencil className='size-4' />
                        </Button>
                        <Button
                          size='icon'
                          variant='ghost'
                          aria-label={t('Toggle')}
                          onClick={() => void handleToggleKey(key)}
                        >
                          <ShieldCheck className='size-4' />
                        </Button>
                        <Button
                          size='icon'
                          variant='ghost'
                          className='text-destructive'
                          aria-label={t('Delete')}
                          onClick={() => void handleDeleteKey(key)}
                        >
                          <Trash2 className='size-4' />
                        </Button>
                      </div>
                    </TableCell>
                  </TableRow>
                ))}
                {keys.length === 0 && (
                  <TableRow>
                    <TableCell colSpan={7} className='text-center text-muted-foreground'>
                      {loading ? t('Loading...') : t('No keys')}
                    </TableCell>
                  </TableRow>
                )}
              </TableBody>
            </Table>
          </TabsContent>

          <TabsContent value='groups' className='mt-4'>
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>{t('Group')}</TableHead>
                  <TableHead>{t('Base Multiplier')}</TableHead>
                  <TableHead>{t('Custom Multiplier')}</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {groups.map((group) => (
                  <TableRow key={String(group.id)}>
                    <TableCell>{group.name || String(group.id)}</TableCell>
                    <TableCell>{displayValue(group.rate_multiplier)}</TableCell>
                    <TableCell>{displayValue(group.custom_multiplier)}</TableCell>
                  </TableRow>
                ))}
                {groups.length === 0 && (
                  <TableRow>
                    <TableCell colSpan={3} className='text-center text-muted-foreground'>
                      {t('No groups')}
                    </TableCell>
                  </TableRow>
                )}
              </TableBody>
            </Table>
          </TabsContent>

          <TabsContent value='models' className='mt-4'>
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>{t('Model')}</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {models.map((model) => (
                  <TableRow key={model.id}>
                    <TableCell className='font-mono text-xs'>
                      {model.name || model.id}
                    </TableCell>
                  </TableRow>
                ))}
                {models.length === 0 && (
                  <TableRow>
                    <TableCell className='text-center text-muted-foreground'>
                      {t('No models')}
                    </TableCell>
                  </TableRow>
                )}
              </TableBody>
            </Table>
          </TabsContent>

          <TabsContent value='usage' className='mt-4'>
            <pre className='bg-muted/40 max-h-96 overflow-auto rounded-lg p-3 text-xs'>
              {usage == null ? t('No usage data') : JSON.stringify(usage, null, 2)}
            </pre>
          </TabsContent>
        </Tabs>

        <UpstreamKeyDialog
          open={keyDialogOpen}
          onOpenChange={setKeyDialogOpen}
          accountId={account.id}
          groups={groups}
          record={editingKey}
          onSaved={() => void refresh()}
        />
      </SheetContent>
    </Sheet>
  )
}

function InfoCard({ label, value }: { label: string; value: string }) {
  return (
    <div className='rounded-lg border p-3'>
      <div className='text-xs text-muted-foreground'>{label}</div>
      <div className='mt-1 truncate text-sm font-medium'>{value}</div>
    </div>
  )
}
