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
import { EyeOff } from 'lucide-react'
import { useMemo } from 'react'
import { useTranslation } from 'react-i18next'

import { Checkbox } from '@/components/ui/checkbox'
import { Label } from '@/components/ui/label'
import { TitledCard } from '@/components/ui/titled-card'

// ============================================================================
// GroupMonitorExclusionCard —— 分组定价页「不参与模型监控的分组」（spec 180）
// ============================================================================
//
// 勾选后该分组及其下所有模型不会出现在模型状态页（排行榜、分组探针、模型卡片）。
// 配置写入 group_ratio_setting.monitor_excluded_groups，后端 summary 同样过滤，
// 两边一致，避免「前端藏起来但仍占用统计口径」。

type GroupMonitorExclusionCardProps = {
  /** 分组倍率 JSON（group → ratio），用于列出全部分组 */
  groupRatio: string
  /** 已排除的分组（JSON 数组字符串） */
  excluded: string
  onChange: (nextJson: string) => void
}

function parseGroupNames(raw: string): string[] {
  try {
    const parsed = JSON.parse(raw || '{}')
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      return Object.keys(parsed as Record<string, unknown>)
    }
  } catch {
    // JSON 还在编辑中，忽略解析错误
  }
  return []
}

function parseExcluded(raw: string): Set<string> {
  try {
    const parsed = JSON.parse(raw || '[]')
    if (Array.isArray(parsed)) {
      return new Set(
        parsed.filter((item): item is string => typeof item === 'string')
      )
    }
  } catch {
    // ignore
  }
  return new Set()
}

export function GroupMonitorExclusionCard({
  groupRatio,
  excluded,
  onChange,
}: GroupMonitorExclusionCardProps) {
  const { t } = useTranslation()
  const names = useMemo(() => parseGroupNames(groupRatio), [groupRatio])
  const excludedSet = useMemo(() => parseExcluded(excluded), [excluded])

  const toggle = (name: string, next: boolean) => {
    const set = new Set(excludedSet)
    if (next) {
      set.add(name)
    } else {
      set.delete(name)
    }
    // 按分组列表原顺序输出，diff 更稳定
    onChange(JSON.stringify(names.filter((item) => set.has(item))))
  }

  return (
    <TitledCard
      title={t('Exclude groups from monitor')}
      description={t(
        'Groups excluded from model monitoring will not appear in the leaderboard or probe views.'
      )}
      icon={<EyeOff className='h-4 w-4' />}
      iconTone='warning'
      disableHoverEffect
    >
      {names.length === 0 ? (
        <p className='text-muted-foreground text-sm'>
          {t('No groups configured yet. Add groups in the pricing table first.')}
        </p>
      ) : (
        <div className='divide-y rounded-md border'>
          {names.map((name) => (
            <div
              key={name}
              className='flex items-center justify-between gap-3 px-3 py-2'
            >
              <span className='truncate text-sm'>{name}</span>
              <div className='flex items-center gap-2'>
                <Checkbox
                  id={`exclude-monitor-${name}`}
                  checked={excludedSet.has(name)}
                  onCheckedChange={(value) => toggle(name, value === true)}
                />
                <Label
                  htmlFor={`exclude-monitor-${name}`}
                  className='cursor-pointer text-xs'
                >
                  <span className='sr-only'>{name} </span>
                  {t('Exclude')}
                </Label>
              </div>
            </div>
          ))}
        </div>
      )}
    </TitledCard>
  )
}
