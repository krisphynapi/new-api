/*
Copyright (C) 2023-2026 QuantumNous
GNU Affero General Public License v3.0+
*/
import { Pencil, Plus, Trash2, Wallet } from 'lucide-react'
import { useCallback, useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { ConfirmDialog } from '@/components/confirm-dialog'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table'

import {
  deleteUpstreamAccount,
  getUpstreamAccount,
  listUpstreamAccounts,
  type UpstreamAccount,
  type UpstreamAccountDetail,
} from './api'
import { UpstreamAccountDialog } from './account-dialog'
import { UpstreamManageDrawer } from './manage-drawer'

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

export function UpstreamAccountsPanel() {
  const { t } = useTranslation()
  const [accounts, setAccounts] = useState<UpstreamAccount[]>([])
  const [loading, setLoading] = useState(false)
  const [dialogOpen, setDialogOpen] = useState(false)
  const [editing, setEditing] = useState<UpstreamAccountDetail | null>(null)
  const [manageAccount, setManageAccount] = useState<UpstreamAccountDetail | null>(null)
  const [deleting, setDeleting] = useState<UpstreamAccount | null>(null)

  const load = useCallback(async () => {
    setLoading(true)
    try {
      const res = await listUpstreamAccounts()
      if (res.success) setAccounts(res.data ?? [])
      else toast.error(res.message || t('Failed to load accounts'))
    } catch {
      toast.error(t('Failed to load accounts'))
    } finally {
      setLoading(false)
    }
  }, [t])

  useEffect(() => {
    void load()
  }, [load])

  async function handleManage(account: UpstreamAccount) {
    const res = await getUpstreamAccount(account.id)
    if (!res.success || !res.data) {
      toast.error(res.message || t('Failed to load account'))
      return
    }
    setManageAccount(res.data)
  }

  async function handleEdit(account: UpstreamAccount) {
    const res = await getUpstreamAccount(account.id)
    if (!res.success || !res.data) {
      toast.error(res.message || t('Failed to load account'))
      return
    }
    setEditing(res.data)
    setDialogOpen(true)
  }

  async function handleDelete() {
    if (!deleting) return
    const res = await deleteUpstreamAccount(deleting.id)
    if (!res.success) {
      toast.error(res.message || t('Delete failed'))
      return
    }
    toast.success(t('Deleted'))
    setDeleting(null)
    void load()
  }

  return (
    <div className='space-y-4'>
      <div className='flex items-center justify-between'>
        <div className='flex items-center gap-2'>
          <Wallet className='size-4 text-muted-foreground' />
          <span className='text-sm font-medium'>{t('Upstream Accounts')}</span>
          <Badge variant='outline'>{accounts.length}</Badge>
        </div>
        <Button
          size='sm'
          onClick={() => {
            setEditing(null)
            setDialogOpen(true)
          }}
        >
          <Plus className='size-4' /> {t('Add Account')}
        </Button>
      </div>

      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>{t('Name')}</TableHead>
            <TableHead>{t('Type')}</TableHead>
            <TableHead>{t('Base URL')}</TableHead>
            <TableHead>{t('Account')}</TableHead>
            <TableHead>{t('Last Checked')}</TableHead>
            <TableHead className='text-right'>{t('Actions')}</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {accounts.map((account) => (
            <TableRow key={account.id}>
              <TableCell>{account.name}</TableCell>
              <TableCell>
                <Badge variant='outline'>{t(typeLabel(account.upstream_type))}</Badge>
              </TableCell>
              <TableCell className='max-w-60 truncate font-mono text-xs'>
                {account.base_url}
              </TableCell>
              <TableCell className='text-xs'>#{account.id}</TableCell>
              <TableCell className='text-xs'>
                {account.last_checked_at
                  ? new Date(account.last_checked_at * 1000).toLocaleString()
                  : '—'}
                {account.last_error && (
                  <div className='text-destructive max-w-56 truncate'>{account.last_error}</div>
                )}
              </TableCell>
              <TableCell className='text-right'>
                <div className='flex justify-end gap-1'>
                  <Button size='sm' variant='outline' onClick={() => void handleManage(account)}>
                    <Wallet className='size-3.5' /> {t('Manage')}
                  </Button>
                  <Button
                    size='icon'
                    variant='ghost'
                    aria-label={t('Edit')}
                    onClick={() => void handleEdit(account)}
                  >
                    <Pencil className='size-4' />
                  </Button>
                  <Button
                    size='icon'
                    variant='ghost'
                    className='text-destructive'
                    aria-label={t('Delete')}
                    onClick={() => setDeleting(account)}
                  >
                    <Trash2 className='size-4' />
                  </Button>
                </div>
              </TableCell>
            </TableRow>
          ))}
          {accounts.length === 0 && (
            <TableRow>
              <TableCell colSpan={6} className='text-center text-muted-foreground'>
                {loading ? t('Loading...') : t('No upstream accounts')}
              </TableCell>
            </TableRow>
          )}
        </TableBody>
      </Table>

      <UpstreamAccountDialog
        open={dialogOpen}
        onOpenChange={setDialogOpen}
        account={editing}
        onSaved={() => void load()}
      />

      {manageAccount && (
        <UpstreamManageDrawer
          open={Boolean(manageAccount)}
          onOpenChange={(open) => {
            if (!open) setManageAccount(null)
          }}
          account={manageAccount}
          onChanged={() => void load()}
        />
      )}

      <ConfirmDialog
        open={Boolean(deleting)}
        onOpenChange={(open) => {
          if (!open) setDeleting(null)
        }}
        title={t('Delete upstream account?')}
        desc={t('This removes the stored credentials from this console. The upstream account itself is not deleted.')}
        destructive
        handleConfirm={() => void handleDelete()}
      />
    </div>
  )
}
