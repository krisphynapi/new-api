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
*/
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Sparkles } from 'lucide-react'
import { useEffect, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'

import { SectionPageLayout } from '@/components/layout'
import {
  SettingsPageFormActions,
  SettingsPageProvider,
} from '@/features/system-settings/components/settings-page-context'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Checkbox } from '@/components/ui/checkbox'
import { IconBadge } from '@/components/ui/icon-badge'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Textarea } from '@/components/ui/textarea'
import { hasPermission } from '@/lib/admin-permissions'
import { api } from '@/lib/api'
import { useAuthStore } from '@/stores/auth-store'
import { toast } from 'sonner'

import {
  getAdminLuckyWheelConfig, getLuckyWheelStats,
  type LuckyWheelConfig, type LuckyWheelPrize, type LuckyWheelMilestone, type LuckyWheelRankingTier,
} from '../lucky-wheel/api'

async function saveAdminConfig(cfg: LuckyWheelConfig): Promise<void> {
  await api.put('/api/lucky-wheel/admin/config', cfg)
}
async function grantChances(userId: number, delta: number): Promise<void> {
  await api.post('/api/lucky-wheel/admin/grant', { user_id: userId, delta })
}

function Panel(props: { title: string; children: ReactNode; extra?: ReactNode }) {
  return (
    <Card>
      <CardHeader className='py-2.5'>
        <CardTitle className='flex items-center justify-between text-sm'>
          <span>{props.title}</span>
          {props.extra}
        </CardTitle>
      </CardHeader>
      <CardContent className='pb-4'>{props.children}</CardContent>
    </Card>
  )
}

export function LuckyWheelAdmin() {
  const { t } = useTranslation()
  const queryClient = useQueryClient()
  const cfgQuery = useQuery({ queryKey: ['lucky-wheel', 'admin-config'], queryFn: getAdminLuckyWheelConfig })
  const statsQuery = useQuery({ queryKey: ['lucky-wheel', 'stats'], queryFn: getLuckyWheelStats })
  const [actionsContainer, setActionsContainer] = useState<HTMLDivElement | null>(null)
  const [draft, setDraft] = useState<LuckyWheelConfig | null>(null)
  const [grantUid, setGrantUid] = useState('')
  const [grantDelta, setGrantDelta] = useState('')
  const currentUser = useAuthStore((state) => state.auth.user)
  const canConfigure = hasPermission(currentUser, 'lucky_wheel', 'configure')
  const canGrant = hasPermission(currentUser, 'lucky_wheel', 'grant')

  useEffect(() => {
    if (cfgQuery.data) {
      setDraft({
        ...cfgQuery.data,
        prizes: cfgQuery.data.prizes || [],
        milestones: cfgQuery.data.milestones || [],
        ranking_tiers: cfgQuery.data.ranking_tiers || [],
      })
    }
  }, [cfgQuery.data])

  const invalidate = () => {
    queryClient.invalidateQueries({ queryKey: ['lucky-wheel', 'admin-config'] })
    queryClient.invalidateQueries({ queryKey: ['lucky-wheel', 'config'] })
    queryClient.invalidateQueries({ queryKey: ['lucky-wheel', 'stats'] })
    queryClient.invalidateQueries({ queryKey: ['lucky-wheel', 'milestone'] })
  }
  const mutation = useMutation({
    mutationFn: saveAdminConfig,
    onSuccess: () => { toast.success(t('Saved')); invalidate() },
    onError: (err: unknown) => toast.error((err as { response?: { data?: { message?: string } } })?.response?.data?.message || t('Save failed')),
  })
  const grantMutation = useMutation({
    mutationFn: () => grantChances(Number(grantUid), Number(grantDelta)),
    onSuccess: () => { toast.success(t('Tickets adjusted')); setGrantUid(''); setGrantDelta(''); invalidate() },
    onError: (err: unknown) => toast.error((err as { response?: { data?: { message?: string } } })?.response?.data?.message || t('Save failed')),
  })

  const sum = draft?.prizes.reduce((s, x) => s + (Number(x.probability) || 0), 0) ?? 0
  const valid = sum === 100
  const setPrize = (i: number, patch: Partial<LuckyWheelPrize>) =>
    setDraft((prev) => prev ? { ...prev, prizes: prev.prizes.map((p, j) => j === i ? { ...p, ...patch } : p) } : prev)
  const setMilestone = (i: number, patch: Partial<LuckyWheelMilestone>) =>
    setDraft((prev) => prev ? { ...prev, milestones: prev.milestones.map((m, j) => j === i ? { ...m, ...patch } : m) } : prev)
  const setTier = (i: number, patch: Partial<LuckyWheelRankingTier>) =>
    setDraft((prev) => prev ? { ...prev, ranking_tiers: prev.ranking_tiers.map((t, j) => j === i ? { ...t, ...patch } : t) } : prev)

  return (
    <SettingsPageProvider actionsContainer={actionsContainer}>
      <SectionPageLayout>
        <SectionPageLayout.Title>
          <div className='flex items-center gap-2'>
            <IconBadge tone='chart-4' size='sm'><Sparkles /></IconBadge>
            <span>{t('Game Management')}</span>
          </div>
        </SectionPageLayout.Title>
        <SectionPageLayout.Actions>
          <div ref={setActionsContainer} className='flex flex-wrap items-center justify-end gap-2' />
        </SectionPageLayout.Actions>
        <SectionPageLayout.Content>
          {draft && canConfigure && (
            <SettingsPageFormActions
              onSave={() => mutation.mutate(draft)}
              isSaving={mutation.isPending}
              isSaveDisabled={!valid}
              saveLabel='Save'
            />
          )}

          {cfgQuery.isError ? (
            <div className='p-8 text-center text-red-500'>
              {t('Failed to load config. Need admin permission (OptionWrite).')}
            </div>
          ) : !draft ? (
            <div className='p-8 text-center text-muted-foreground'>{t('Loading')}...</div>
          ) : (
            <div className='mx-auto flex w-full max-w-5xl flex-col gap-3'>
              <div className='grid grid-cols-3 gap-2'>
                <Card><CardContent className='p-3'>
                  <div className='text-muted-foreground text-[11px]'>{t('Total draws')}</div>
                  <div className='text-lg font-bold tabular-nums'>{statsQuery.data?.total_draws ?? 0}</div>
                </CardContent></Card>
                <Card><CardContent className='p-3'>
                  <div className='text-muted-foreground text-[11px]'>{t('Tickets granted')}</div>
                  <div className='text-lg font-bold tabular-nums'>{statsQuery.data?.total_tickets_granted ?? 0}</div>
                </CardContent></Card>
                <Card><CardContent className='p-3'>
                  <div className='text-muted-foreground text-[11px]'>{t('Total probability')}</div>
                  <div className={`text-lg font-bold tabular-nums ${sum === 100 ? 'text-green-600' : 'text-red-600'}`}>{sum}%</div>
                </CardContent></Card>
              </div>

              <Panel title={t('General')}>
                <div className='flex flex-wrap items-end gap-3'>
                  <div className='flex items-center gap-2 pb-1'>
                    <Checkbox id='lw-enabled' checked={draft.enabled}
                      onCheckedChange={(v) => setDraft({ ...draft, enabled: !!v })} />
                    <Label htmlFor='lw-enabled'>{t('Enable lucky wheel')}</Label>
                  </div>
                  <div className='grid flex-1 grid-cols-1 gap-3 sm:grid-cols-3'>
                    <div className='space-y-1'>
                      <Label className='text-xs'>{t('Money per ticket (CNY)')}</Label>
                      <Input className='h-8' type='number' value={draft.money_per_chance}
                        onChange={(e) => setDraft({ ...draft, money_per_chance: Number(e.target.value) })} />
                    </div>
                    <div className='space-y-1'>
                      <Label className='text-xs'>{t('Ticket validity (days)')}</Label>
                      <Input className='h-8' type='number' value={draft.chance_validity_days}
                        onChange={(e) => setDraft({ ...draft, chance_validity_days: Number(e.target.value) })} />
                    </div>
                    <div className='space-y-1'>
                      <Label className='text-xs'>{t('Daily draw limit (0=unlimited)')}</Label>
                      <Input className='h-8' type='number' value={draft.daily_draw_limit}
                        onChange={(e) => setDraft({ ...draft, daily_draw_limit: Number(e.target.value) })} />
                    </div>
                  </div>
                </div>
              </Panel>

              <Panel title={t('Weekly Ranking Rewards')}
                extra={<div className='flex items-center gap-2'>
                  <Checkbox id='lw-rank-enabled' checked={draft.ranking_enabled}
                    onCheckedChange={(v) => setDraft({ ...draft, ranking_enabled: !!v })} />
                  <Label htmlFor='lw-rank-enabled' className='text-xs'>{t('Enable')}</Label>
                </div>}>
                <p className='text-muted-foreground mb-2 text-xs'>
                  {t('Weekly quota usage ranking: rank N grants the configured tickets, settled every Monday.')}
                </p>
                <div className='space-y-2'>
                  {(draft.ranking_tiers || []).map((tier, i) => (
                    <div key={i} className='flex flex-wrap items-center gap-2'>
                      <span className='w-20 text-sm'>{t('Rank')} #{tier.rank}</span>
                      <Input className='h-8 w-20' type='number' value={tier.rank}
                        onChange={(e) => setTier(i, { rank: Number(e.target.value) })} placeholder={t('Rank')} />
                      <Input className='h-8 w-24' type='number' value={tier.tickets}
                        onChange={(e) => setTier(i, { tickets: Number(e.target.value) })} placeholder={t('Tickets')} />
                      <Button variant='destructive' size='sm' className='ml-auto h-8'
                        onClick={() => setDraft({ ...draft, ranking_tiers: draft.ranking_tiers.filter((_, j) => j !== i) })}>
                        {t('Delete')}
                      </Button>
                    </div>
                  ))}
                  <Button variant='outline' size='sm' onClick={() =>
                    setDraft({ ...draft, ranking_tiers: [...(draft.ranking_tiers || []),
                      { rank: (draft.ranking_tiers?.length || 0) + 1, tickets: 1 }] })
                  }>{t('Add rank')}</Button>
                </div>
              </Panel>

              <Panel title={`${t('Prizes')} / ${t('Stock')}`}
                extra={<Button variant='outline' size='sm' onClick={() =>
                  setDraft({ ...draft, prizes: [...draft.prizes,
                    { id: `p${Date.now()}`, name: t('New prize'), probability: 0, stock: 10, quota: 0, type: 'quota', content: '', order: draft.prizes.length }] })
                }>{t('Add prize')}</Button>}>
                <div className='space-y-2'>
                  {draft.prizes.map((p, i) => (
                    <div key={i} className='rounded-md border p-2'>
                      <div className='grid grid-cols-2 gap-2 sm:grid-cols-12 sm:items-center'>
                        <div className='col-span-2 sm:col-span-3 space-y-1'>
                          <Label className='text-[11px]'>{t('Name')}</Label>
                          <Input className='h-8' value={p.name} onChange={(e) => setPrize(i, { name: e.target.value })} />
                        </div>
                        <div className='col-span-1 sm:col-span-2 space-y-1'>
                          <Label className='text-[11px]'>{t('Probability')}%</Label>
                          <Input className='h-8' type='number' value={p.probability}
                            onChange={(e) => setPrize(i, { probability: Number(e.target.value) })} />
                        </div>
                        <div className='col-span-1 sm:col-span-1 space-y-1'>
                          <Label className='text-[11px]'>{t('Stock')}</Label>
                          <Input className='h-8' type='number' value={p.stock}
                            onChange={(e) => setPrize(i, { stock: Number(e.target.value) })} />
                        </div>
                        <div className='col-span-2 sm:col-span-3 space-y-1'>
                          <Label className='text-[11px]'>{t('Prize type')}</Label>
                          <div className='flex gap-1'>
                            <Button type='button' size='sm' className='h-8 flex-1 px-2'
                              variant={(p.type || 'quota') === 'quota' ? 'default' : 'outline'}
                              onClick={() => setPrize(i, { type: 'quota' })}>{t('Quota prize')}</Button>
                            <Button type='button' size='sm' className='h-8 flex-1 px-2'
                              variant={p.type === 'content' ? 'default' : 'outline'}
                              onClick={() => setPrize(i, { type: 'content' })}>{t('Content prize')}</Button>
                          </div>
                        </div>
                        {(p.type || 'quota') === 'quota' ? (
                          <div className='col-span-2 sm:col-span-2 space-y-1'>
                            <Label className='text-[11px]'>{t('Quota')}</Label>
                            <Input className='h-8' type='number' value={p.quota}
                              onChange={(e) => setPrize(i, { quota: Number(e.target.value) })} />
                          </div>
                        ) : <div className='hidden sm:block sm:col-span-2' />}
                        <div className='col-span-2 sm:col-span-1 flex items-end justify-end'>
                          <Button variant='destructive' size='sm' className='h-8'
                            onClick={() => setDraft({ ...draft, prizes: draft.prizes.filter((_, j) => j !== i) })}>
                            {t('Delete')}
                          </Button>
                        </div>
                      </div>
                      {p.type === 'content' && (
                        <div className='mt-2 space-y-1'>
                          <Label className='text-[11px]'>{t('Content (shown to winner)')}</Label>
                          <Textarea className='min-h-16' value={p.content || ''}
                            placeholder={t('e.g. API key or redeem instructions')}
                            onChange={(e) => setPrize(i, { content: e.target.value })} />
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              </Panel>

              <Panel title={t('Recharge Milestones')}
                extra={<Button variant='outline' size='sm' onClick={() =>
                  setDraft({ ...draft, milestones: [...draft.milestones,
                    { id: `m${Date.now()}`, threshold: 100, tickets: 1 }] })
                }>{t('Add milestone')}</Button>}>
                <div className='space-y-2'>
                  {draft.milestones.map((m, i) => (
                    <div key={i} className='flex flex-wrap items-center gap-2'>
                      <Input className='h-8 w-28' type='number' value={m.threshold}
                        onChange={(e) => setMilestone(i, { threshold: Number(e.target.value) })} placeholder={t('Amount (CNY)')} />
                      <Input className='h-8 w-24' type='number' value={m.tickets}
                        onChange={(e) => setMilestone(i, { tickets: Number(e.target.value) })} placeholder={t('Tickets')} />
                      <span className='text-muted-foreground flex-1 text-xs'>
                        {t('Reach')} ¥{m.threshold} → {m.tickets} {t('Tickets')}
                      </span>
                      <Button variant='destructive' size='sm' className='ml-auto h-8'
                        onClick={() => setDraft({ ...draft, milestones: draft.milestones.filter((_, j) => j !== i) })}>
                        {t('Delete')}
                      </Button>
                    </div>
                  ))}
                </div>
              </Panel>

              <Panel title={t('Grant Tickets')}>
                <div className='flex flex-wrap items-end gap-2'>
                  <div className='space-y-1'>
                    <Label className='text-xs'>{t('User ID')}</Label>
                    <Input className='h-8 w-28' type='number' value={grantUid}
                      onChange={(e) => setGrantUid(e.target.value)} placeholder='UID' />
                  </div>
                  <div className='space-y-1'>
                    <Label className='text-xs'>{t('Tickets delta (+/-)')}</Label>
                    <Input className='h-8 w-28' type='number' value={grantDelta}
                      onChange={(e) => setGrantDelta(e.target.value)} placeholder='+1 / -1' />
                  </div>
                  <Button size='sm' className='h-8' disabled={!canGrant || !grantUid || !grantDelta || grantMutation.isPending}
                    onClick={() => grantMutation.mutate()}>{t('Grant')}</Button>
                </div>
              </Panel>
            </div>
          )}
        </SectionPageLayout.Content>
      </SectionPageLayout>
    </SettingsPageProvider>
  )
}
