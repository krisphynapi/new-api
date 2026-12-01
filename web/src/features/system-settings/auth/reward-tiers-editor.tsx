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
// ----------------------------------------------------------------------------
// 邀请/受邀梯度奖励编辑控件（可视化，非 JSON）。
// 值以 JSON 字符串在 option 中保存：[{"completed":1,"quota":1000},...]。
// 供「额度设置」页复用（受邀者 / 邀请者各一）。
// ----------------------------------------------------------------------------
import { Plus, Trash2 } from 'lucide-react'
import { useTranslation } from 'react-i18next'

import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import {
  parseRewardTiers,
  type RewardTier,
} from './reward-tiers'




type RewardTiersEditorProps = {
  value: string
  onChange: (value: string) => void
  disabled?: boolean
}

/** 梯度编辑器：完成 OAuth 数量 → 奖励额度；值以 JSON 字符串回调。 */
export function RewardTiersEditor(props: RewardTiersEditorProps) {
  const { t } = useTranslation()
  const tiers = parseRewardTiers(props.value)
  const emit = (next: RewardTier[]) => props.onChange(JSON.stringify(next))
  const patch = (index: number, next: Partial<RewardTier>) =>
    emit(tiers.map((tier, i) => (i === index ? { ...tier, ...next } : tier)))

  return (
    <div className='space-y-2'>
      <div className='text-muted-foreground grid grid-cols-[1fr_1fr_auto] gap-2 text-xs font-medium'>
        <div>{t('Completed OAuth bindings')}</div>
        <div>{t('Reward quota')}</div>
        <div className='w-9' />
      </div>
      {tiers.map((tier, index) => (
        <div key={tier.completed} className='grid grid-cols-[1fr_1fr_auto] gap-2'>
          <Input
            type='number'
            min={1}
            value={tier.completed}
            disabled={props.disabled}
            onChange={(e) =>
              patch(index, { completed: Number(e.target.value) || 0 })
            }
          />
          <Input
            type='number'
            min={0}
            value={tier.quota}
            disabled={props.disabled}
            onChange={(e) =>
              patch(index, { quota: Number(e.target.value) || 0 })
            }
          />
          <Button
            type='button'
            variant='ghost'
            size='icon'
            aria-label={t('Delete')}
            disabled={props.disabled}
            onClick={() => emit(tiers.filter((_, i) => i !== index))}
          >
            <Trash2 className='size-4' />
          </Button>
        </div>
      ))}
      <Button
        type='button'
        variant='outline'
        size='sm'
        disabled={props.disabled}
        onClick={() => emit([...tiers, { completed: 0, quota: 0 }])}
      >
        <Plus className='mr-1 size-4' />
        {t('Add tier')}
      </Button>
    </div>
  )
}
