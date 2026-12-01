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

import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Switch } from '@/components/ui/switch'
import { cn } from '@/lib/utils'

import {
  createWildMonkeyRule,
  deleteWildMonkeyRule,
  getWildMonkeyRules,
  updateWildMonkeyRule,
  type WildMonkeyRule,
  type WildMonkeyRuleOp,
} from '../api'

/** 四种操作的中文说明直接写成 i18n key，避免界面出现裸英文。 */
const RULE_OP_LABELS: Record<WildMonkeyRuleOp, string> = {
  set: 'Set to the value',
  delete: 'Remove this field',
  append: 'Append to the existing value',
  trim_replace: 'Replace old with new',
}

const RULE_OP_HINTS: Record<WildMonkeyRuleOp, string> = {
  set: 'Overwrites the field. Value is parsed as JSON when possible, otherwise treated as a string.',
  delete: 'The field is removed from the outgoing request body.',
  append: 'String values are concatenated, arrays get an extra item, objects get an extra key.',
  trim_replace: 'Write «old=>new». Every occurrence of old is replaced with new.',
}

/**
 * WildMonkeyRulesDialog 请求级参数映射编辑器。
 *
 * 规则按渠道绑定、按 sort 依次执行，每条作用在**发往上游的请求体**上：
 * 用户在调试模式里看到的请求体可以直接拿来写路径。
 */
export function WildMonkeyRulesDialog(props: {
  channelId: number
  channelName: string
  open: boolean
  onOpenChange: (v: boolean) => void
}) {
  const { t } = useTranslation()
  const queryClient = useQueryClient()

  const [path, setPath] = useState('')
  const [op, setOp] = useState<WildMonkeyRuleOp>('set')
  const [value, setValue] = useState('')
  // 正在编辑的规则 id，0 表示当前是新建表单。
  const [editingId, setEditingId] = useState(0)
  const [editingEnabled, setEditingEnabled] = useState(true)
  const [editingSort, setEditingSort] = useState(0)

  const rulesQuery = useQuery({
    queryKey: ['wild-monkey-rules', props.channelId],
    queryFn: () => getWildMonkeyRules(props.channelId),
    enabled: props.open,
  })

  const invalidate = () =>
    void queryClient.invalidateQueries({
      queryKey: ['wild-monkey-rules', props.channelId],
    })

  const resetForm = () => {
    setPath('')
    setOp('set')
    setValue('')
    setEditingId(0)
    setEditingEnabled(true)
    setEditingSort(0)
  }

  const saveMutation = useMutation({
    mutationFn: () =>
      editingId > 0
        ? updateWildMonkeyRule(props.channelId, editingId, {
            path,
            op,
            value,
            sort: editingSort,
            enabled: editingEnabled,
          })
        : createWildMonkeyRule(props.channelId, {
            path,
            op,
            value,
            sort: editingSort,
            enabled: editingEnabled,
          }),
    onSuccess: (res) => {
      const ok = (res as { success?: boolean }).success
      if (ok) {
        toast.success(t('Rule saved'))
        resetForm()
        invalidate()
      } else {
        toast.error((res as { message?: string }).message || t('Failed to save rule'))
      }
    },
    onError: () => toast.error(t('Failed to save rule')),
  })

  const deleteMutation = useMutation({
    mutationFn: (ruleId: number) => deleteWildMonkeyRule(props.channelId, ruleId),
    onSuccess: (res) => {
      if ((res as { success?: boolean }).success) {
        toast.success(t('Rule deleted'))
        invalidate()
      } else {
        toast.error((res as { message?: string }).message || t('Failed to delete rule'))
      }
    },
    onError: () => toast.error(t('Failed to delete rule')),
  })

  const startEdit = (rule: WildMonkeyRule) => {
    setEditingId(rule.id)
    setPath(rule.path)
    setOp(rule.op)
    setValue(rule.value)
    setEditingEnabled(rule.enabled)
    setEditingSort(rule.sort)
  }

  const rules = rulesQuery.data ?? []

  return (
    <Dialog open={props.open} onOpenChange={props.onOpenChange}>
      <DialogContent className='max-h-[85vh] overflow-y-auto p-5 sm:max-w-3xl sm:p-6'>
        <DialogHeader>
          <DialogTitle>
            {t('Request mapping')} · {props.channelName}
          </DialogTitle>
          <DialogDescription>
            {t(
              'Rewrite the request body before it is sent upstream. Rules run in order and only touch the outgoing request, never the client payload.'
            )}
          </DialogDescription>
        </DialogHeader>

        {/* ── 已有规则 ─────────────────────────────────────── */}
        <div className='space-y-2'>
          {rules.length === 0 ? (
            <p className='text-muted-foreground text-xs'>
              {t('No rules yet. Requests pass through unchanged.')}
            </p>
          ) : (
            rules.map((rule) => (
              <div
                key={rule.id}
                className='flex flex-wrap items-center gap-2 rounded-md border px-2.5 py-2 text-xs'
              >
                <span className='min-w-0 font-mono break-all'>
                  {rule.path}
                </span>
                <span className='text-muted-foreground'>
                  {t(RULE_OP_LABELS[rule.op] ?? rule.op)}
                </span>
                {rule.value ? (
                  <span className='text-muted-foreground min-w-0 truncate font-mono'>
                    = {rule.value}
                  </span>
                ) : null}
                {!rule.enabled && (
                  <span className='text-muted-foreground'>
                    ({t('Disabled')})
                  </span>
                )}
                <Button
                  size='sm'
                  variant='outline'
                  className='ml-auto h-7 text-xs'
                  onClick={() => startEdit(rule)}
                >
                  {t('Edit')}
                </Button>
                <Button
                  size='sm'
                  variant='ghost'
                  className='text-destructive h-7 text-xs'
                  disabled={deleteMutation.isPending}
                  onClick={() => deleteMutation.mutate(rule.id)}
                >
                  <Trash2 className='size-3' aria-hidden='true' />
                </Button>
              </div>
            ))
          )}
        </div>

        {/* ── 新增 / 编辑 ──────────────────────────────────── */}
        <div className='bg-muted/20 space-y-3 rounded-lg border p-3 sm:p-4'>
          <div className='grid gap-4 md:grid-cols-2'>
            <div className='space-y-2'>
              <Label htmlFor='wm-rule-path'>{t('Path')}</Label>
              <Input
                id='wm-rule-path'
                value={path}
                onChange={(e) => setPath(e.target.value)}
                placeholder='messages[0].role'
                className='font-mono'
              />
              <p className='text-muted-foreground text-xs'>
                {t('Use dots for nesting, index for arrays, * for every item.')}
              </p>
            </div>
            <div className='space-y-2'>
              <Label>{t('Action')}</Label>
              {/* 4 个固定动作改用 2×2 分段选择：不用下拉就没有浮层，
                  长文案能整格换行，点击区域也够大。 */}
              <div
                role='radiogroup'
                aria-label={t('Action')}
                className='grid grid-cols-2 gap-2'
              >
                {(Object.keys(RULE_OP_LABELS) as WildMonkeyRuleOp[]).map((k) => {
                  const active = op === k
                  return (
                    <button
                      key={k}
                      type='button'
                      role='radio'
                      aria-checked={active}
                      onClick={() => setOp(k)}
                      className={cn(
                        'focus-visible:ring-ring rounded-lg border px-3 py-2.5 text-left text-xs leading-5 transition-colors focus-visible:ring-2 focus-visible:outline-none',
                        active
                          ? 'border-primary/60 bg-primary/10 text-foreground font-medium'
                          : 'border-border text-muted-foreground hover:bg-muted/40'
                      )}
                    >
                      {t(RULE_OP_LABELS[k])}
                    </button>
                  )
                })}
              </div>
              <p className='text-muted-foreground text-xs leading-5'>
                {t(RULE_OP_HINTS[op])}
              </p>
            </div>
          </div>

          {op !== 'delete' && (
            <div className='space-y-2'>
              <Label htmlFor='wm-rule-value'>
                {op === 'trim_replace' ? t('old=>new') : t('Value')}
              </Label>
              <Input
                id='wm-rule-value'
                value={value}
                onChange={(e) => setValue(e.target.value)}
                placeholder={op === 'trim_replace' ? 'gpt-4o=>gpt-5' : '0.7'}
                className='font-mono'
              />
            </div>
          )}

          <div className='flex flex-wrap items-center gap-4'>
            <div className='flex items-center gap-2'>
              <Switch
                id='wm-rule-enabled'
                checked={editingEnabled}
                onCheckedChange={(v) => setEditingEnabled(!!v)}
              />
              <Label htmlFor='wm-rule-enabled' className='cursor-pointer text-xs'>
                {t('Enabled')}
              </Label>
            </div>
            <div className='flex items-center gap-2'>
              <Label htmlFor='wm-rule-sort' className='text-xs'>
                {t('Order')}
              </Label>
              <Input
                id='wm-rule-sort'
                type='number'
                value={editingSort}
                onChange={(e) => setEditingSort(Number(e.target.value || 0))}
                className='h-7 w-20 text-xs'
              />
            </div>
            <Button
              size='sm'
              disabled={
                saveMutation.isPending || !path.trim() || (op !== 'delete' && !value)
              }
              onClick={() => saveMutation.mutate()}
            >
              <Plus className='size-3' aria-hidden='true' />
              {editingId > 0 ? t('Save changes') : t('Add rule')}
            </Button>
            {editingId > 0 && (
              <Button size='sm' variant='ghost' onClick={resetForm}>
                {t('Cancel')}
              </Button>
            )}
          </div>
        </div>
      </DialogContent>
    </Dialog>
  )
}
