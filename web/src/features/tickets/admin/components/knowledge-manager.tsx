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
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Plus, Trash2 } from 'lucide-react'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { EmptyState } from '@/components/empty-state'
import { LoadingState } from '@/components/loading-state'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { Switch } from '@/components/ui/switch'
import { Textarea } from '@/components/ui/textarea'
import { handleServerError } from '@/lib/handle-server-error'

import {
  adminCreateKnowledge,
  adminDeleteKnowledge,
  adminListKnowledge,
  adminUpdateKnowledge,
  type KnowledgeEntry,
  type TicketCategory,
} from '../../api'
import { TICKET_CATEGORY_LABELS } from '../../constants'

type KnowledgeManagerProps = {
  canWrite: boolean
}

/** 知识库管理（spec 315）：机器人回答的依据，由站长自行维护。 */
export function KnowledgeManager(props: KnowledgeManagerProps) {
  const { t } = useTranslation()
  const queryClient = useQueryClient()
  const [editing, setEditing] = useState<KnowledgeEntry | null>(null)
  const [creating, setCreating] = useState(false)
  const [filter, setFilter] = useState<TicketCategory | 'all'>('all')

  const listQuery = useQuery({
    queryKey: ['tickets', 'knowledge', filter],
    queryFn: () =>
      adminListKnowledge(filter === 'all' ? undefined : filter),
    staleTime: 30_000,
  })

  const invalidate = () => {
    void queryClient.invalidateQueries({ queryKey: ['tickets', 'knowledge'] })
  }

  const deleteMutation = useMutation({
    mutationFn: (id: number) => adminDeleteKnowledge(id),
    onSuccess: () => {
      invalidate()
      toast.success(t('Knowledge entry deleted'))
    },
    onError: (error: Error) => handleServerError(error, t('Failed to delete')),
  })

  // 防御：接口异常或返回非数组时退化为空列表，避免 entries.map 抛错导致整页白屏。
  const entries: KnowledgeEntry[] = Array.isArray(listQuery.data)
    ? listQuery.data
    : []

  const renderList = () => {
    if (listQuery.isPending) {
      return <LoadingState className='py-6' />
    }
    if (entries.length === 0) {
      return (
        <EmptyState
          title={t('No knowledge entries')}
          description={t(
            'Add the answers the support bot should be able to give.'
          )}
        />
      )
    }
    return (
      <ul className='flex flex-col gap-2'>
        {entries.map((entry) => (
          <li
            key={entry.id}
            className='flex items-start justify-between gap-3 rounded-lg border px-3 py-2'
          >
            <div className='min-w-0 flex-1'>
              <div className='flex flex-wrap items-center gap-2'>
                <span className='truncate text-sm font-medium'>{entry.title}</span>
                {!entry.enabled && (
                  <Badge variant='secondary'>{t('Disabled')}</Badge>
                )}
                <span className='text-muted-foreground text-xs'>
                  {t('{{count}} hits', { count: entry.hit_count })}
                </span>
              </div>
              <p className='text-muted-foreground mt-1 line-clamp-2 text-xs whitespace-pre-wrap'>
                {entry.content}
              </p>
              {entry.keywords && (
                <p className='text-muted-foreground mt-1 text-[11px]'>
                  {t('Keywords')}: {entry.keywords}
                </p>
              )}
            </div>
            {props.canWrite && (
              <div className='flex shrink-0 items-center gap-1'>
                <Button
                  type='button'
                  size='sm'
                  variant='ghost'
                  onClick={() => setEditing(entry)}
                >
                  {t('Edit')}
                </Button>
                <Button
                  type='button'
                  size='sm'
                  variant='ghost'
                  className='text-destructive'
                  onClick={() => deleteMutation.mutate(entry.id)}
                  disabled={deleteMutation.isPending}
                  aria-label={t('Delete')}
                >
                  <Trash2 className='size-4' />
                </Button>
              </div>
            )}
          </li>
        ))}
      </ul>
    )
  }

  return (
    <div className='flex flex-col gap-3'>
      <div className='flex flex-wrap items-center justify-between gap-2'>
        <Select
          value={filter}
          onValueChange={(value) => setFilter(value as TicketCategory | 'all')}
        >
          <SelectTrigger className='w-44'>
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectGroup>
              <SelectItem value='all'>{t('All categories')}</SelectItem>
              {Object.entries(TICKET_CATEGORY_LABELS).map(
                ([value, label]: [string, string]) => (
                  <SelectItem key={value} value={value}>
                    {t(label)}
                  </SelectItem>
                )
              )}
            </SelectGroup>
          </SelectContent>
        </Select>
        {props.canWrite && (
          <Button type='button' size='sm' onClick={() => setCreating(true)}>
            <Plus data-icon='inline-start' />
            {t('Add entry')}
          </Button>
        )}
      </div>

      {renderList()}

      {creating && (
        <KnowledgeDialog
          open={creating}
          onOpenChange={setCreating}
          onSaved={() => {
            setCreating(false)
            invalidate()
          }}
        />
      )}
      {editing && (
        <KnowledgeDialog
          open={editing !== null}
          entry={editing}
          onOpenChange={(open) => {
            if (!open) setEditing(null)
          }}
          onSaved={() => {
            setEditing(null)
            invalidate()
          }}
        />
      )}
    </div>
  )
}

type KnowledgeDialogProps = {
  open: boolean
  entry?: KnowledgeEntry
  onOpenChange: (open: boolean) => void
  onSaved: () => void
}

function KnowledgeDialog(props: KnowledgeDialogProps) {
  const { t } = useTranslation()
  const [title, setTitle] = useState(props.entry?.title ?? '')
  const [content, setContent] = useState(props.entry?.content ?? '')
  const [keywords, setKeywords] = useState(props.entry?.keywords ?? '')
  const [category, setCategory] = useState<TicketCategory>(
    props.entry?.category ?? 'other'
  )
  const [enabled, setEnabled] = useState(props.entry?.enabled ?? true)

  const saveMutation = useMutation({
    mutationFn: async () => {
      const payload = { title, content, keywords, category, enabled }
      if (props.entry) {
        return adminUpdateKnowledge(props.entry.id, payload)
      }
      return adminCreateKnowledge(payload)
    },
    onSuccess: () => {
      toast.success(t('Knowledge entry saved'))
      props.onSaved()
    },
    onError: (error: Error) => handleServerError(error, t('Failed to save')),
  })

  return (
    <Dialog open={props.open} onOpenChange={props.onOpenChange}>
      <DialogContent className='sm:max-w-lg'>
        <DialogHeader>
          <DialogTitle>
            {props.entry ? t('Edit knowledge entry') : t('Add knowledge entry')}
          </DialogTitle>
          <DialogDescription>
            {t('The support bot answers from these entries.')}
          </DialogDescription>
        </DialogHeader>
        <div className='flex flex-col gap-4'>
          <div className='flex flex-col gap-2'>
            <Label htmlFor='knowledge-title'>{t('Title')}</Label>
            <Input
              id='knowledge-title'
              value={title}
              onChange={(event) => setTitle(event.target.value)}
              maxLength={200}
            />
          </div>
          <div className='flex flex-col gap-2'>
            <Label htmlFor='knowledge-content'>{t('Answer')}</Label>
            <Textarea
              id='knowledge-content'
              rows={6}
              value={content}
              onChange={(event) => setContent(event.target.value)}
            />
          </div>
          <div className='flex flex-col gap-2'>
            <Label htmlFor='knowledge-keywords'>{t('Keywords')}</Label>
            <Input
              id='knowledge-keywords'
              value={keywords}
              onChange={(event) => setKeywords(event.target.value)}
              placeholder={t('Comma separated, e.g. 充值,到账')}
            />
          </div>
          <div className='flex flex-col gap-2'>
            <Label htmlFor='knowledge-category'>{t('Category')}</Label>
            <Select
              value={category}
              onValueChange={(value) => setCategory(value as TicketCategory)}
            >
              <SelectTrigger id='knowledge-category' className='w-full'>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectGroup>
                  {Object.entries(TICKET_CATEGORY_LABELS).map(
                    ([value, label]: [string, string]) => (
                      <SelectItem key={value} value={value}>
                        {t(label)}
                      </SelectItem>
                    )
                  )}
                </SelectGroup>
              </SelectContent>
            </Select>
          </div>
          <div className='flex items-center justify-between rounded-lg border px-3 py-2'>
            <Label htmlFor='knowledge-enabled'>{t('Enabled')}</Label>
            <Switch
              id='knowledge-enabled'
              checked={enabled}
              onCheckedChange={setEnabled}
            />
          </div>
        </div>
        <DialogFooter>
          <Button
            type='button'
            variant='outline'
            onClick={() => props.onOpenChange(false)}
          >
            {t('Cancel')}
          </Button>
          <Button
            type='button'
            onClick={() => saveMutation.mutate()}
            disabled={
              saveMutation.isPending ||
              title.trim().length === 0 ||
              content.trim().length === 0
            }
          >
            {saveMutation.isPending ? t('Saving…') : t('Save')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
