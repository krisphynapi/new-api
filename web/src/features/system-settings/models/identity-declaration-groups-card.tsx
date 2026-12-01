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
import { Globe2 } from 'lucide-react'
import { useMemo } from 'react'
import { useTranslation } from 'react-i18next'

import { Switch } from '@/components/ui/switch'
import { TitledCard } from '@/components/ui/titled-card'

// ============================================================================
// IdentityDeclarationGroupsCard —— 分组定价页「需身份声明分组」配置（spec 039）
// ============================================================================
//
// 管理员在这里勾选哪些分组属于「海外/需声明分组」：未完成「非中国大陆用户
// 身份声明」的用户将看不到、也用不了这些分组（服务端硬拦截见 middleware/auth.go）。
//
// 数据来源：分组名从 GroupRatio（分组倍率 JSON）的 key 提取；勾选结果写入
// declaration_setting.overseas_groups（JSON 数组字符串）。

type IdentityDeclarationGroupsCardProps = {
  /** 分组倍率 JSON（group → ratio），用于列出全部分组 */
  groupRatio: string
  /** 需声明分组（JSON 数组字符串，如 ["113混合gpt","172ccmax"]） */
  declarationGroups: string
  /** 勾选变化 → 回写 JSON 数组字符串 */
  onChange: (nextJson: string) => void
  /** 声明机制总开关：false（默认）= 不拦截，所有分组正常开放 */
  declarationEnabled: boolean
  /** 总开关变化 → 回写布尔 */
  onEnabledChange: (next: boolean) => void
}

/** 从分组倍率 JSON 中提取分组名（保持原顺序）。 */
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

/** 解析已勾选的需声明分组。 */
function parseDeclared(raw: string): string[] {
  try {
    const parsed = JSON.parse(raw || '[]')
    if (Array.isArray(parsed)) {
      return parsed.filter((item): item is string => typeof item === 'string')
    }
  } catch {
    // ignore
  }
  return []
}

export function IdentityDeclarationGroupsCard({
  groupRatio,
  declarationGroups,
  onChange,
  declarationEnabled,
  onEnabledChange,
}: IdentityDeclarationGroupsCardProps) {
  const { t } = useTranslation()
  const names = useMemo(() => parseGroupNames(groupRatio), [groupRatio])
  const declared = useMemo(
    () => new Set(parseDeclared(declarationGroups)),
    [declarationGroups]
  )

  const toggle = (name: string, next: boolean) => {
    const set = new Set(declared)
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
      title={t('Groups requiring identity declaration')}
      description={t(
        'Users must confirm that they are not mainland China users before they can use these groups.'
      )}
      icon={<Globe2 className='h-4 w-4' />}
      iconTone='info'
      disableHoverEffect
    >
      <div className='flex items-center justify-between gap-3 rounded-md border px-3 py-2'>
        <div className='flex flex-col gap-0.5'>
          <span className='text-sm font-medium'>
            {t('Enable identity declaration')}
          </span>
          <span className='text-muted-foreground text-xs'>
            {declarationEnabled
              ? t('ON: selected groups require the declaration before use.')
              : t('OFF: all groups work normally for everyone.')}
          </span>
        </div>
        <Switch
          checked={declarationEnabled}
          onCheckedChange={(value) => onEnabledChange(value === true)}
          aria-label={t('Enable identity declaration')}
        />
      </div>
      {(!declarationEnabled || names.length === 0) ? (
        <p className='text-muted-foreground text-sm'>
          {!declarationEnabled
            ? t(
                'Declaration is off. Turn it on to restrict the selected groups.'
              )
            : t(
                'No groups configured yet. Add groups in the pricing table first.'
              )}
        </p>
      ) : (
        <div className='divide-y rounded-md border'>
          {names.map((name) => (
            <div
              key={name}
              className='flex items-center justify-between gap-3 px-3 py-2'
            >
              <span className='truncate text-sm'>{name}</span>
              <Switch
                checked={declared.has(name)}
                onCheckedChange={(value) => toggle(name, value === true)}
                aria-label={name}
              />
            </div>
          ))}
        </div>
      )}
    </TitledCard>
  )
}
