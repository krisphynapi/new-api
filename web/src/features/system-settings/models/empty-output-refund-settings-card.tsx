import { useEffect, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Switch } from '@/components/ui/switch'
import { getGroups } from '@/features/users/api'
import { useSystemOptions } from '@/features/system-settings/hooks/use-system-options'
import { useUpdateOption } from '@/features/system-settings/hooks/use-update-option'
import { requireServerSuccess } from '@/lib/server-error-message'
import { cn } from '@/lib/utils'

export function EmptyOutputRefundSettingsCard() {
  const { t } = useTranslation()
  const optionsQuery = useSystemOptions()
  const updateOption = useUpdateOption()
  const options = optionsQuery.data?.data as Record<string, unknown> | undefined
  const [enabled, setEnabled] = useState(false)
  const [groups, setGroups] = useState<string[]>([])
  const [search, setSearch] = useState('')

  useEffect(() => {
    if (!options) return
    setEnabled(options['empty_output_refund_setting.enabled'] === true || options['empty_output_refund_setting.enabled'] === 'true')
    const raw = options['empty_output_refund_setting.groups']
    let list: string[] = []
    if (Array.isArray(raw)) list = raw.map(String)
    else if (typeof raw === 'string') {
      try { list = JSON.parse(raw) as string[] } catch { list = [] }
    }
    setGroups(list)
  }, [options])

  const [allGroups, setAllGroups] = useState<string[]>([])
  useEffect(() => {
    let alive = true
    void requireServerSuccess(getGroups()).then((res) => {
      if (!alive) return
      setAllGroups((res.data ?? []).filter((g) => g !== 'auto'))
    }).catch(() => undefined)
    return () => { alive = false }
  }, [])

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase()
    if (!q) return allGroups
    return allGroups.filter((g) => g.toLowerCase().includes(q))
  }, [allGroups, search])

  const toggle = (g: string) => {
    setGroups((prev) => prev.includes(g) ? prev.filter((x) => x !== g) : [...prev, g])
  }

  const save = async () => {
    try {
      await Promise.all([
        updateOption.mutateAsync({ key: 'empty_output_refund_setting.enabled', value: enabled }),
        updateOption.mutateAsync({ key: 'empty_output_refund_setting.groups', value: JSON.stringify(groups) }),
      ])
      toast.success(t('Saved'))
    } catch {
      toast.error(t('Save failed'))
    }
  }

  return (
    <Card className='space-y-4 p-4'>
      <div className='flex items-center justify-between gap-3'>
        <div>
          <div className='text-sm font-semibold'>{t('Empty output compensation')}</div>
          <p className='text-muted-foreground text-xs'>
            {t('Credits back zero-output requests in selected groups.')}
          </p>
        </div>
        <Switch checked={enabled} onCheckedChange={setEnabled} />
      </div>
      <div className='space-y-2'>
        <Label>{t('Groups')}</Label>
        <Input value={search} onChange={(e) => setSearch(e.target.value)} placeholder={t('Search groups')} />
        <div className='flex max-h-40 flex-wrap gap-2 overflow-y-auto rounded-md border p-2'>
          {filtered.length === 0 && <span className='text-muted-foreground text-xs'>{t('No groups')}</span>}
          {filtered.map((g) => (
            <button
              key={g}
              type='button'
              onClick={() => toggle(g)}
              className={cn(
                'rounded-md border px-2 py-1 text-xs',
                groups.includes(g) ? 'border-primary bg-primary/10 text-primary' : 'bg-muted/40'
              )}
            >
              {g}
            </button>
          ))}
        </div>
        <div className='flex flex-wrap gap-1'>
          {groups.map((g) => <Badge key={g} variant='secondary'>{g}</Badge>)}
        </div>
      </div>
      <Button size='sm' onClick={save} disabled={updateOption.isPending}>{t('Save')}</Button>
    </Card>
  )
}
