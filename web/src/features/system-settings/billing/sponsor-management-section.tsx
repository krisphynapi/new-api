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
import { Loader2, RefreshCw, Search, Trash2 } from 'lucide-react'
import { useCallback, useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { UserAvatar } from '@/components/ui/user-avatar'
import {
  adjustSponsor,
  deleteSponsorAdjustment,
  getSponsorOverview,
  listSponsorAdjustments,
  searchSponsorUsers,
  type SponsorAdjustMode,
  type SponsorAdjustment,
  type SponsorOverviewRow,
  type SponsorUser,
} from '@/features/rankings/api'
import { handleServerError } from '@/lib/handle-server-error'

import { SettingsSection } from '../components/settings-section'
import { pick } from '@/lib/pick'

// ============================================================================
// SponsorManagementSection —— 系统设置「赞助管理」（spec 039，仅 root 可见）
// ============================================================================
//
// 场景：线下赞助（私信转账等）不走支付网关，不会进 top_ups，因此不出现在赞助榜。
// 管理员在这里把它手动计入某用户，并标注赞助时间段，保证统计口径一致。
//
// 三种操作：增加 / 减少 / 覆盖（把该用户赞助总额设为指定值）。
// 统计口径：赞助榜总额 = 真实充值 + 手动调账（服务端 UNION 汇总）。

/**
 * 把 `<input type="datetime-local">` 的值解析为 unix 秒（spec 049）。
 *
 * 输入形如 `2026-01-01T12:30`（本地时区，不带时区后缀）。
 *
 * 为什么不用 `new Date(str)`：各浏览器对「无时区 ISO 串」的处理不一致
 * （部分按 UTC 解释），会造成时间**偏移 8 小时**。这里显式按本地时间
 * 构造 Date，保证入库时间戳与界面上看到的一致。
 *
 * 空串返回 0 —— 约定 0 表示「不指定时间」（统计时不限制窗口）。
 */
function parseLocalDateTime(value: string): number {
  const v = value.trim()
  if (!v) return 0
  const m = v.match(/^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2}))?$/)
  if (!m) {
    const t = new Date(v).getTime()
    return Number.isFinite(t) ? Math.floor(t / 1000) : 0
  }
  const d = new Date(
    Number(m[1]),
    Number(m[2]) - 1,
    Number(m[3]),
    Number(m[4]),
    Number(m[5]),
    m[6] ? Number(m[6]) : 0
  )
  return Math.floor(d.getTime() / 1000)
}


function formatMoney(value: number): string {
  if (!Number.isFinite(value)) return '¥0'
  return `¥${value.toLocaleString(undefined, {
    minimumFractionDigits: 0,
    maximumFractionDigits: 2,
  })}`
}

function formatTime(unix: number): string {
  if (!unix) return '-'
  return new Date(unix * 1000).toLocaleString()
}

export function SponsorManagementSection() {
  const { t } = useTranslation()

  // 选择账号
  const [keyword, setKeyword] = useState('')
  const [searching, setSearching] = useState(false)
  const [candidates, setCandidates] = useState<SponsorUser[]>([])
  const [selected, setSelected] = useState<SponsorUser | null>(null)

  // 调账表单
  // spec 075：老板要求「以后不用增加或减少，直接覆盖」→ 固定为 set
  const [mode] = useState<SponsorAdjustMode>('set')
  const [amount, setAmount] = useState('')
  // spec 075：覆盖时同时填「赞助次数」
  const [count, setCount] = useState('')
  // spec 049：赞助时间从「时间段（起止两个日期）」改为**单个时间点**。
  //
  // 老板要求：「我要填的是一个时间点，不是一个时间段」。
  // 存储层不变（仍写 period_start / period_end），提交时把同一个时间戳
  // 同时写入两个字段（start == end），约定「两者相等 = 这是一个时间点」。
  // 这样统计口径（区间是否有交集）对「点」天然成立，无需改 SQL。
  const [sponsorTime, setSponsorTime] = useState('')
  const [note, setNote] = useState('')
  const [submitting, setSubmitting] = useState(false)

  // 明细
  const [adjustments, setAdjustments] = useState<SponsorAdjustment[]>([])
  const [loadingList, setLoadingList] = useState(false)

  // 全量总览（spec 045）—— 充值 + 调账合并，老板要「把所有赞助都列出来」
  const [overview, setOverview] = useState<SponsorOverviewRow[]>([])
  const [loadingOverview, setLoadingOverview] = useState(false)

  const loadOverview = useCallback(async () => {
    setLoadingOverview(true)
    try {
      const res = await getSponsorOverview()
      if (res.success) setOverview(res.data.items ?? [])
    } catch {
      setOverview([])
    } finally {
      setLoadingOverview(false)
    }
  }, [])

  useEffect(() => {
    void loadOverview()
  }, [loadOverview])

  /**
   * 点总览表里的一行 → 直接选中该用户，后续调账表单/明细立刻跟上。
   *
   * 老板要求「我可以直接在那里调整」，所以总览表不只是展示，
   * 点行即把该用户灌进下面的调账流程，省去再搜一次。
   */
  const handlePickFromOverview = useCallback((row: SponsorOverviewRow) => {
    setSelected({
      id: row.user_id,
      username: row.username,
      avatar: row.avatar,
    })
    setCandidates([])
  }, [])

  const loadAdjustments = useCallback(async (userId: number) => {
    setLoadingList(true)
    try {
      const res = await listSponsorAdjustments(userId)
      if (res.success) setAdjustments(res.data.items ?? [])
    } catch {
      setAdjustments([])
    } finally {
      setLoadingList(false)
    }
  }, [])

  const handleSearch = useCallback(async () => {
    setSearching(true)
    try {
      const res = await searchSponsorUsers(keyword.trim())
      if (res.success) setCandidates(res.data.items ?? [])
    } catch (error) {
      handleServerError(error, t('Search failed'))
    } finally {
      setSearching(false)
    }
  }, [keyword, t])

  useEffect(() => {
    if (selected) void loadAdjustments(selected.id)
  }, [selected, loadAdjustments])

  const handleSubmit = async () => {
    if (!selected) {
      toast.error(t('Please select an account first'))
      return
    }
    const value = Number(amount)
    if (!Number.isFinite(value) || value < 0) {
      toast.error(t('Please enter a valid amount'))
      return
    }
    if (mode !== 'set' && value <= 0) {
      toast.error(t('Amount must be greater than 0'))
      return
    }
    // spec 049：只解析一个时间点（datetime-local 的值形如 2026-01-01T12:30）。
    // 留空 = 不指定时间（传 0/0，表示不限时间）。
    const ts = parseLocalDateTime(sponsorTime)
    const start = ts
    const end = ts

    setSubmitting(true)
    try {
      const res = await adjustSponsor({
        user_id: selected.id,
        mode,
        amount: value,
        count: Number.isFinite(Number(count)) ? Math.max(0, Math.trunc(Number(count))) : 0,
        period_start: start,
        period_end: end,
        note: note.trim(),
      })
      if (res.success) {
        toast.success(
          res.data?.changed
            ? `${t('Adjustment applied')} · ${t('Total')} ${formatMoney(res.data.total)}`
            : t('No change')
        )
        setAmount('')
        setCount('')
        setNote('')
        void loadAdjustments(selected.id)
        // 调账改变总览数字，同步刷新（老板要在一个页面里看到全貌）
        void loadOverview()
      } else {
        handleServerError(res, t('Operation failed'))
      }
    } catch (error) {
      handleServerError(error, t('Operation failed'))
    } finally {
      setSubmitting(false)
    }
  }

  const handleDelete = async (id: number) => {
    try {
      const res = await deleteSponsorAdjustment(id)
      if (res.success) {
        toast.success(t('Adjustment revoked'))
        if (selected) void loadAdjustments(selected.id)
        void loadOverview()
      } else {
        handleServerError(res, t('Operation failed'))
      }
    } catch (error) {
      handleServerError(error, t('Operation failed'))
    }
  }

  return (
    <SettingsSection title={t('Sponsor management')}>
      <p className='text-muted-foreground text-sm'>
        {t(
          'Manually record offline sponsorships. The sponsor leaderboard total equals real top-ups plus manual adjustments.'
        )}
      </p>

      {/* 0. 全量赞助总览（spec 045）—— 老板要「把所有赞助都列出来」，
          不管是手动添加的、数据库里的真实充值，一眼看清谁赞助了几次。
          点任意一行即选中该账号，直接进入下方调账流程。 */}
      <Card className='space-y-3 p-4'>
        <div className='flex flex-wrap items-center gap-2'>
          <Label>{t('All sponsorships')}</Label>
          <span className='text-muted-foreground text-xs'>
            {t('Click a row to adjust that account directly.')}
          </span>
          <Button
            size='sm'
            variant='ghost'
            className='ml-auto'
            onClick={() => void loadOverview()}
            disabled={loadingOverview}
          >
            {loadingOverview ? (
              <Loader2 className='h-4 w-4 animate-spin' />
            ) : (
              <RefreshCw className='h-4 w-4' />
            )}
          </Button>
        </div>

        {loadingOverview && (
            <p className='text-muted-foreground text-sm'>{t('Loading…')}</p>
          )}
          {!loadingOverview && overview.length === 0 && (
            <p className='text-muted-foreground text-sm'>
              {t('No sponsorships recorded yet')}
            </p>
          )}
          {!loadingOverview && overview.length > 0 && (<div className='overflow-x-auto rounded-md border'>
            <table className='w-full text-sm'>
              <thead className='bg-muted/40 text-muted-foreground text-xs'>
                <tr>
                  <th className='px-3 py-2 text-left font-medium'>
                    {t('Account')}
                  </th>
                  <th className='px-3 py-2 text-right font-medium'>
                    {t('Top-ups')}
                  </th>
                  <th className='px-3 py-2 text-right font-medium'>
                    {t('Manual adjustments')}
                  </th>
                  <th className='px-3 py-2 text-right font-medium'>
                    {t('Total')}
                  </th>
                  <th className='px-3 py-2 text-right font-medium'>
                    {t('Count')}
                  </th>
                </tr>
              </thead>
              <tbody className='divide-y'>
                {overview.map((row) => {
                  const isActive = selected?.id === row.user_id
                  return (
                    <tr
                      key={row.user_id}
                      onClick={() => handlePickFromOverview(row)}
                      className={
                        isActive
                          ? 'bg-muted/60 cursor-pointer'
                          : 'hover:bg-muted/40 cursor-pointer'
                      }
                    >
                      <td className='px-3 py-2'>
                        <div className='flex items-center gap-2'>
                          <UserAvatar
                            source={{
                              avatar: row.avatar,
                              github_id: row.github_id,
                              username: row.username,
                            }}
                            className='size-6 shrink-0'
                            fallbackClassName='text-[10px]'
                          />
                          <span className='min-w-0 truncate'>
                            {row.username || `#${row.user_id}`}
                          </span>
                          <span className='text-muted-foreground shrink-0 text-[11px]'>
                            #{row.user_id}
                          </span>
                        </div>
                      </td>
                      <td className='px-3 py-2 text-right font-mono text-xs'>
                        {formatMoney(row.real_money)}
                      </td>
                      <td
                        className={
                          row.adjust_money < 0
                            ? 'px-3 py-2 text-right font-mono text-xs text-rose-600 dark:text-rose-400'
                            : 'px-3 py-2 text-right font-mono text-xs'
                        }
                      >
                        {row.adjust_money > 0 ? '+' : ''}
                        {formatMoney(row.adjust_money)}
                      </td>
                      <td className='px-3 py-2 text-right font-mono text-xs font-medium'>
                        {formatMoney(row.total_money)}
                      </td>
                      <td className='text-muted-foreground px-3 py-2 text-right text-xs'>
                        {row.total_times}
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      {/* 1. 选择账号 */}
      <Card className='space-y-3 p-4'>
        <Label>{t('Select account')}</Label>
        <div className='flex gap-2'>
          <Input
            value={keyword}
            onChange={(event) => setKeyword(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Enter') void handleSearch()
            }}
            placeholder={t('Search by username, ID or email')}
          />
          <Button variant='outline' onClick={handleSearch} disabled={searching}>
            {searching ? (
              <Loader2 className='h-4 w-4 animate-spin' />
            ) : (
              <Search className='h-4 w-4' />
            )}
          </Button>
        </div>

        {candidates.length > 0 && (
          <ul className='max-h-48 divide-y overflow-y-auto rounded-md border'>
            {candidates.map((user) => (
              <li key={user.id}>
                <button
                  type='button'
                  onClick={() => {
                    setSelected(user)
                    setCandidates([])
                  }}
                  className='hover:bg-muted/60 flex w-full items-center gap-3 px-3 py-2 text-left'
                >
                  <UserAvatar
                    source={{ avatar: user.avatar, username: user.username }}
                    className='size-7 shrink-0'
                    fallbackClassName='text-[11px]'
                  />
                  <span className='min-w-0 flex-1 truncate text-sm'>
                    {user.username}
                    {user.display_name ? ` (${user.display_name})` : ''}
                  </span>
                  <span className='text-muted-foreground shrink-0 text-xs'>
                    #{user.id}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        )}

        {selected && (
          <div className='bg-muted/40 flex items-center gap-3 rounded-md px-3 py-2'>
            <UserAvatar
              source={{ avatar: selected.avatar, username: selected.username }}
              className='size-7 shrink-0'
              fallbackClassName='text-[11px]'
            />
            <span className='text-sm font-medium'>
              {selected.username} #{selected.id}
            </span>
            <Button
              size='sm'
              variant='ghost'
              className='ml-auto'
              onClick={() => setSelected(null)}
            >
              {t('Cancel')}
            </Button>
          </div>
        )}
      </Card>

      {/* 2. 调账表单 */}
      <Card className='space-y-4 p-4'>
        <div className='grid gap-4 sm:grid-cols-2'>
          <div className='space-y-2'>
            {/* spec 075：老板要求「以后不用增加或减少，我们直接覆盖」→ 取消操作类型选择器，
                改为固定「覆盖」：填多少，榜上就显示多少。 */}
            <Label>{t('Total amount (¥)')}</Label>
            <Input
              type='number'
              min={0}
              step='0.01'
              value={amount}
              onChange={(event) => setAmount(event.target.value)}
              placeholder='0.00'
            />
            <p className='text-muted-foreground text-[11px]'>
              {t(
                'Overrides the sponsor total. Later real payments will not add to it again.'
              )}
            </p>
          </div>
          <div className='space-y-2'>
            <Label>{t('Sponsorship count')}</Label>
            <Input
              type='number'
              min={0}
              step='1'
              value={count}
              onChange={(event) => setCount(event.target.value)}
              placeholder='0'
            />
            <p className='text-muted-foreground text-[11px]'>
              {t('How many times this account has sponsored in total.')}
            </p>
          </div>
          {/* spec 049：赞助时间 = **单个时间点**（老板要求「填的是时间点不是时间段」）。
              datetime-local 精确到分钟；留空表示不指定时间。 */}
          <div className='space-y-2'>
            <Label>{t('Sponsorship time')}</Label>
            <Input
              type='datetime-local'
              value={sponsorTime}
              onChange={(event) => setSponsorTime(event.target.value)}
            />
            <p className='text-muted-foreground text-[11px]'>
              {t('A single point in time. Leave blank if not applicable.')}
            </p>
          </div>
        </div>
        <div className='space-y-2'>
          <Label>{t('Note (optional)')}</Label>
          <Input
            value={note}
            onChange={(event) => setNote(event.target.value)}
            placeholder={t('e.g. private transfer')}
            maxLength={200}
          />
        </div>
        <Button onClick={handleSubmit} disabled={submitting || !selected}>
          {submitting && <Loader2 className='mr-2 h-4 w-4 animate-spin' />}
          {t('Apply adjustment')}
        </Button>
      </Card>

      {/* 3. 调账明细 */}
      {selected && (
        <Card className='space-y-3 p-4'>
          <Label>
            {t('Adjustment history')} · {selected.username}
          </Label>
          {loadingList && (
              <p className='text-muted-foreground text-sm'>{t('Loading…')}</p>
            )}
            {!loadingList && adjustments.length === 0 && (
              <p className='text-muted-foreground text-sm'>
                {t('No adjustments yet')}
              </p>
            )}
            {!loadingList && adjustments.length > 0 && (<ul className='divide-y rounded-md border'>
              {adjustments.map((row) => (
                <li
                  key={row.id}
                  className='flex items-center gap-3 px-3 py-2 text-sm'
                >
                  <span
                    className={
                      row.amount >= 0
                        ? 'font-mono text-emerald-600 dark:text-emerald-400'
                        : 'font-mono text-rose-600 dark:text-rose-400'
                    }
                  >
                    {row.amount >= 0 ? '+' : ''}
                    {formatMoney(row.amount)}
                  </span>
                  <span className='text-muted-foreground min-w-0 flex-1 truncate text-xs'>
                    {/* spec 049：区分「时间点」与「时间段」。
                        start == end → 时间点（新格式），只显示一个时间；
                        start <  end → 历史区间数据，仍显示 起 ~ 止。 */}
                    {pick(
                      [
                        [
                          row.period_start === row.period_end,
                          formatTime(row.period_start),
                        ],
                        [
                          row.period_start > 0,
                          `${formatTime(row.period_start)} ~ ${formatTime(row.period_end)}`,
                        ],
                      ],
                      t('No time specified')
                    )}
                    {row.note ? ` · ${row.note}` : ''}
                  </span>
                  <span className='text-muted-foreground shrink-0 text-xs'>
                    {row.operator_name || `#${row.operator_id}`}
                  </span>
                  <Button
                    size='icon'
                    variant='ghost'
                    onClick={() => handleDelete(row.id)}
                    aria-label={t('Revoke')}
                  >
                    <Trash2 className='h-4 w-4' />
                  </Button>
                </li>
              ))}
            </ul>
          )}
        </Card>
      )}
    </SettingsSection>
  )
}
