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
import { Images, Tags } from 'lucide-react'
import { useMemo } from 'react'
import { useTranslation } from 'react-i18next'

import { Checkbox } from '@/components/ui/checkbox'
import { Label } from '@/components/ui/label'
import { TitledCard } from '@/components/ui/titled-card'

// ============================================================================
// GroupMediaTagsCard —— 分组定价页「媒体类型标签」配置（spec 174）
// ============================================================================
//
// 管理员在这里给分组打媒体类型标签：图像处理 / 音频处理 / 视频处理三个页面
// 只列出打了对应标签的分组及其模型。未打任何标签的分组保持纯文本用途，
// 不会出现在媒体处理页。
//
// 分组名从 GroupRatio（分组倍率 JSON）的 key 提取；勾选结果写入
// group_ratio_setting.group_media_tags（JSON：{分组: [标签]}）。

export type MediaTag = 'image' | 'audio' | 'video'

const MEDIA_TAGS: MediaTag[] = ['image', 'audio', 'video']

const TAG_LABEL: Record<MediaTag, string> = {
  image: 'Image',
  audio: 'Audio',
  video: 'Video',
}

type GroupMediaTagsCardProps = {
  /** 分组倍率 JSON（group → ratio），用于列出全部分组 */
  groupRatio: string
  /** 分组媒体标签（JSON 字符串，如 {"audio-grp":["audio","video"]}） */
  groupMediaTags: string
  /** 勾选变化 → 回写 JSON 字符串 */
  onChange: (nextJson: string) => void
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

/** 解析已配置的 分组 → 标签（忽略非法标签，保证界面不会渲染出未知标签）。 */
function parseTags(raw: string): Map<string, Set<MediaTag>> {
  const out = new Map<string, Set<MediaTag>>()
  try {
    const parsed = JSON.parse(raw || '{}')
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      for (const [group, tags] of Object.entries(
        parsed as Record<string, unknown>
      )) {
        if (!Array.isArray(tags)) continue
        const set = new Set<MediaTag>()
        for (const tag of tags) {
          if (typeof tag === 'string' && MEDIA_TAGS.includes(tag as MediaTag)) {
            set.add(tag as MediaTag)
          }
        }
        if (set.size > 0) out.set(group, set)
      }
    }
  } catch {
    // ignore
  }
  return out
}

export function GroupMediaTagsCard({
  groupRatio,
  groupMediaTags,
  onChange,
}: GroupMediaTagsCardProps) {
  const { t } = useTranslation()
  const names = useMemo(() => parseGroupNames(groupRatio), [groupRatio])
  const tagsByGroup = useMemo(
    () => parseTags(groupMediaTags),
    [groupMediaTags]
  )

  const toggle = (group: string, tag: MediaTag, next: boolean) => {
    const nextTags = new Map<string, Set<MediaTag>>()
    for (const [name, set] of tagsByGroup) nextTags.set(name, new Set(set))
    const set = nextTags.get(group) ?? new Set<MediaTag>()
    if (next) {
      set.add(tag)
    } else {
      set.delete(tag)
    }
    if (set.size > 0) {
      nextTags.set(group, set)
    } else {
      nextTags.delete(group)
    }
    const payload: Record<string, MediaTag[]> = {}
    for (const name of names) {
      const setForGroup = nextTags.get(name)
      if (setForGroup && setForGroup.size > 0) {
        payload[name] = MEDIA_TAGS.filter((tag) => setForGroup.has(tag))
      }
    }
    onChange(JSON.stringify(payload))
  }

  return (
    <TitledCard
      title={t('Group media types')}
      description={t(
        'Media processing pages only list groups tagged for their type. Groups without any tag stay text-only.'
      )}
      icon={<Tags className='h-4 w-4' />}
      iconTone='info'
      disableHoverEffect
    >
      {names.length === 0 ? (
        <p className='text-muted-foreground text-sm'>
          {t('No groups configured yet. Add groups in the pricing table first.')}
        </p>
      ) : (
        <div className='divide-y rounded-md border'>
          {names.map((name) => {
            const set = tagsByGroup.get(name) ?? new Set<MediaTag>()
            return (
              <div
                key={name}
                className='flex flex-col gap-2 px-3 py-2 sm:flex-row sm:items-center sm:justify-between'
              >
                <span className='truncate text-sm'>{name}</span>
                <div className='flex flex-wrap items-center gap-4'>
                  {MEDIA_TAGS.map((tag) => {
                    const id = `group-media-${name}-${tag}`
                    return (
                      <div key={tag} className='flex items-center gap-2'>
                        <Checkbox
                          id={id}
                          checked={set.has(tag)}
                          onCheckedChange={(value) =>
                            toggle(name, tag, value === true)
                          }
                        />
                        <Label htmlFor={id} className='cursor-pointer text-xs'>
                          {tag === 'image' ? (
                            <Images className='mr-1 inline h-3.5 w-3.5' />
                          ) : null}
                          <span className='sr-only'>{name} </span>
                          {t(TAG_LABEL[tag])}
                        </Label>
                      </div>
                    )
                  })}
                </div>
              </div>
            )
          })}
        </div>
      )}
    </TitledCard>
  )
}