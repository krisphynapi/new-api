import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Download, FileJson, Search, Settings2 } from 'lucide-react'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { JsonCodeEditor } from '@/components/json-code-editor'
import { MultiSelect } from '@/components/multi-select'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Checkbox } from '@/components/ui/checkbox'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { RequestPluginConfigUsers } from '@/features/task-plugins/components/request-plugin-config-users'
import { handleServerError } from '@/lib/handle-server-error'

import { downloadConversationTrace, getConversationTrace, getConversationTraces, getTraceGroups, getTraceSettings, saveTraceSettings, type ConversationTraceSettings, type ConversationTraceSummary } from './api'

const EMPTY_SETTINGS: ConversationTraceSettings = { enabled: false, all_groups: true, groups: [], allowed_users: [], excluded_users: [], retention_days: 30, max_size_mb: 1024 }

function formatBytes(value: number): string {
  if (value < 1024) return `${value} B`
  if (value < 1024 * 1024) return `${(value / 1024).toFixed(1)} KB`
  return `${(value / (1024 * 1024)).toFixed(1)} MB`
}

function downloadBlob(blob: Blob, id: string) {
  const url = URL.createObjectURL(blob)
  const anchor = document.createElement('a')
  anchor.href = url
  anchor.download = `conversation-${id}.json`
  anchor.click()
  URL.revokeObjectURL(url)
}

export function ConversationTracesPage() {
  const { t } = useTranslation()
  const queryClient = useQueryClient()
  const [page, setPage] = useState(1)
  const [selected, setSelected] = useState<ConversationTraceSummary | null>(null)
  const selectedID = selected?.id
  const [search, setSearch] = useState('')
  const settingsQuery = useQuery({ queryKey: ['conversation-trace-settings'], queryFn: getTraceSettings })
  const tracesQuery = useQuery({ queryKey: ['conversation-traces', page], queryFn: () => getConversationTraces(page) })
  const groupsQuery = useQuery({ queryKey: ['conversation-trace-groups'], queryFn: getTraceGroups, staleTime: 60_000 })
  const detailQuery = useQuery({
    queryKey: ['conversation-trace', selectedID],
    queryFn: () => getConversationTrace(selectedID ?? ''),
    enabled: selectedID !== undefined,
  })
  const saveMutation = useMutation({
    mutationFn: saveTraceSettings,
    onSuccess: (settings) => {
      queryClient.setQueryData(['conversation-trace-settings'], settings)
      toast.success(t('Conversation trace settings saved'))
    },
    onError: (error) => handleServerError(error, t('Failed to save conversation trace settings')),
  })
  const settings = settingsQuery.data ?? EMPTY_SETTINGS
  const traces = (tracesQuery.data?.items ?? []).filter((trace) => {
    const query = search.trim().toLowerCase()
    return !query || [trace.username, String(trace.user_id), trace.group, trace.model, trace.protocol].some((value) => value?.toLowerCase().includes(query))
  })
  const updateSettings = (patch: Partial<ConversationTraceSettings>) => {
    if (patch.all_groups === true) {
      saveMutation.mutate({ ...settings, ...patch, groups: [] })
      return
    }
    saveMutation.mutate({ ...settings, ...patch })
  }
  const download = async (trace: ConversationTraceSummary) => {
    try { downloadBlob(await downloadConversationTrace(trace.id), trace.id) }
    catch (error) { handleServerError(error, t('Failed to download conversation trace')) }
  }

  return (
    <main className='mx-auto flex w-full max-w-7xl flex-col gap-6 px-4 py-8 md:px-8'>
      <header className='flex flex-wrap items-start justify-between gap-4'>
        <div className='space-y-2'>
          <p className='text-muted-foreground text-sm font-medium'>{t('Administration')}</p>
          <h1 className='text-3xl font-semibold tracking-tight'>{t('Conversation traces')}</h1>
          <p className='text-muted-foreground max-w-3xl text-sm'>{t('Collect complete conversation history, including tool calls and results, as JSON files.')}</p>
        </div>
        <div className='bg-muted text-muted-foreground flex items-center gap-2 rounded-full px-3 py-1.5 text-xs'><FileJson className='size-4' aria-hidden='true' />{t('Stored as JSON files')}</div>
      </header>
      <Card>
        <CardHeader>
          <CardTitle className='flex items-center gap-2 text-lg'><Settings2 className='size-5' aria-hidden='true' />{t('Collection settings')}</CardTitle>
          <CardDescription>{t('A user exception takes priority over the group selection. Excluded users are never collected.')}</CardDescription>
        </CardHeader>
        <CardContent className='space-y-6'>
          <div className='flex items-start gap-3 rounded-lg border p-4'>
            <Checkbox id='trace-enabled' checked={settings.enabled} onCheckedChange={(checked) => updateSettings({ enabled: checked === true })} disabled={saveMutation.isPending} />
            <div className='space-y-1'><Label htmlFor='trace-enabled' className='font-medium'>{t('Enable conversation trace collection')}</Label><p className='text-muted-foreground text-sm'>{t('Traces contain user prompts, tool arguments, tool results and model responses. Keep access restricted.')}</p></div>
          </div>
          <div className='grid gap-5 lg:grid-cols-2'>
            <section className='space-y-3'>
              <div><h3 className='font-medium'>{t('Groups')}</h3><p className='text-muted-foreground text-sm'>{t('Choose which groups are collected when collection is enabled.')}</p></div>
              <div className='flex items-center gap-3'><Checkbox id='trace-all-groups' checked={settings.all_groups} onCheckedChange={(checked) => updateSettings({ all_groups: checked === true })} disabled={saveMutation.isPending} /><Label htmlFor='trace-all-groups'>{t('Collect all groups')}</Label></div>
              {!settings.all_groups && <MultiSelect id='trace-groups' ariaLabel={t('Groups to collect')} options={(groupsQuery.data ?? []).map((group) => ({ label: group, value: group }))} selected={settings.groups} onChange={(groups) => updateSettings({ groups })} placeholder={t('Select groups...')} disabled={saveMutation.isPending} />}
            </section>
            <section className='space-y-3'>
              <div><h3 className='font-medium'>{t('User exceptions')}</h3><p className='text-muted-foreground text-sm'>{t('Allowed users are collected even when their group is disabled.')}</p></div>
              <div className='space-y-2'><Label htmlFor='trace-allowed-users'>{t('Always collect')}</Label><RequestPluginConfigUsers id='trace-allowed-users' value={settings.allowed_users.map(String)} disabled={saveMutation.isPending} onChange={(users) => updateSettings({ allowed_users: users.map(Number).filter(Number.isInteger) })} /></div>
              <div className='space-y-2'><Label htmlFor='trace-excluded-users'>{t('Never collect')}</Label><RequestPluginConfigUsers id='trace-excluded-users' value={settings.excluded_users.map(String)} disabled={saveMutation.isPending} onChange={(users) => updateSettings({ excluded_users: users.map(Number).filter(Number.isInteger) })} /></div>
            </section>
          </div>
          <section className='grid gap-4 sm:grid-cols-2'>
            <div className='space-y-2'><Label htmlFor='trace-retention'>{t('Retention days')}</Label><Input id='trace-retention' type='number' min={1} max={3650} value={settings.retention_days} disabled={saveMutation.isPending} onChange={(event) => updateSettings({ retention_days: Number(event.target.value) })} /></div>
            <div className='space-y-2'><Label htmlFor='trace-max-size'>{t('Maximum storage (MB)')}</Label><Input id='trace-max-size' type='number' min={64} max={1048576} value={settings.max_size_mb} disabled={saveMutation.isPending} onChange={(event) => updateSettings({ max_size_mb: Number(event.target.value) })} /></div>
          </section>
        </CardContent>
      </Card>
      <Card>
        <CardHeader><CardTitle className='text-lg'>{t('Collected conversations')}</CardTitle><CardDescription>{t('Each conversation is updated with only newly added messages and the latest response.')}</CardDescription></CardHeader>
        <CardContent className='space-y-4'>
          <div className='relative max-w-md'><Search className='text-muted-foreground pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2' aria-hidden='true' /><Input aria-label={t('Filter conversations')} className='pl-9' value={search} onChange={(event) => setSearch(event.target.value)} placeholder={t('Search user, group, model or protocol')} /></div>
          <div className='overflow-x-auto rounded-lg border'><table className='w-full min-w-[760px] text-sm'>
            <thead className='bg-muted/50 text-muted-foreground text-left'><tr>{['Updated', 'User', 'Group', 'Model', 'Protocol', 'History', 'Actions'].map((title) => <th key={title} className='px-4 py-3 font-medium'>{t(title)}</th>)}</tr></thead>
            <tbody>
              {tracesQuery.isPending && <tr><td className='text-muted-foreground px-4 py-8 text-center' colSpan={7}>{t('Loading...')}</td></tr>}
              {!tracesQuery.isPending && traces.length === 0 && <tr><td className='text-muted-foreground px-4 py-8 text-center' colSpan={7}>{t('No conversation traces found')}</td></tr>}
              {traces.map((trace) => <tr key={trace.id} className='border-t'>
                <td className='px-4 py-3 whitespace-nowrap'>{new Date(trace.updated_at).toLocaleString()}</td><td className='px-4 py-3'>{trace.username || `#${trace.user_id}`}</td><td className='px-4 py-3'>{trace.group || '—'}</td><td className='px-4 py-3'>{trace.model || '—'}</td><td className='px-4 py-3'>{trace.protocol}</td>
                <td className='px-4 py-3 whitespace-nowrap'>{t('{{events}} turns · {{messages}} messages · {{size}}', { events: trace.events, messages: trace.messages, size: formatBytes(trace.size) })}</td>
                <td className='px-4 py-3'><div className='flex justify-end gap-2'><Button size='sm' variant='outline' onClick={() => setSelected(trace)}>{t('View')}</Button><Button size='icon-sm' variant='ghost' aria-label={t('Download JSON')} onClick={() => void download(trace)}><Download className='size-4' aria-hidden='true' /></Button></div></td>
              </tr>)}
            </tbody>
          </table></div>
          <div className='flex items-center justify-between gap-3'><p className='text-muted-foreground text-sm'>{t('{{count}} conversations', { count: tracesQuery.data?.total ?? 0 })}</p><div className='flex gap-2'><Button variant='outline' size='sm' disabled={page <= 1} onClick={() => setPage((value) => value - 1)}>{t('Previous')}</Button><Button variant='outline' size='sm' disabled={page * 20 >= (tracesQuery.data?.total ?? 0)} onClick={() => setPage((value) => value + 1)}>{t('Next')}</Button></div></div>
        </CardContent>
      </Card>
      <Dialog open={selected !== null} onOpenChange={(open) => { if (!open) setSelected(null) }}>
        <DialogContent className='max-h-[90vh] max-w-5xl'><DialogHeader><DialogTitle>{t('Conversation JSON')}</DialogTitle><DialogDescription>{t('The full conversation history and ordered request/response events.')}</DialogDescription></DialogHeader>
          <div className='flex justify-end'><Button variant='outline' size='sm' disabled={!detailQuery.data || !selected} onClick={() => { if (selected) void download(selected) }}><Download className='size-4' aria-hidden='true' />{t('Download JSON')}</Button></div>
          <div className='max-h-[65vh] overflow-auto'><JsonCodeEditor value={detailQuery.data ? JSON.stringify(detailQuery.data, null, 2) : '{\n  "loading": true\n}'} onChange={() => undefined} disabled heightClassName='h-[60vh] min-h-[30vh] max-h-[60vh]' ariaLabel={t('Conversation JSON')} /></div>
        </DialogContent>
      </Dialog>
    </main>
  )
}
