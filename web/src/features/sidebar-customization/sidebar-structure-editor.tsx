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
import { useMutation, useQueryClient } from '@tanstack/react-query'
import {
  ChevronDown,
  ChevronUp,
  GripVertical,
  Pencil,
  Plus,
  RotateCcw,
  Trash2,
} from 'lucide-react'
import { useCallback, useEffect, useMemo, useState, type RefObject } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { TitledCard } from '@/components/ui/titled-card'

import {
  getSidebarStructureFor,
  saveSidebarStructureFor,
  type SidebarScope,
} from './api'
import { DEFAULT_SIDEBAR_STRUCTURE } from './default-structure'
import { getDefaultSystemSettingsStructure } from './default-system-structure'
import { SIDEBAR_ICON_CHOICES, resolveSidebarIcon } from './icon-registry'
import type {
  SidebarStructure,
  SidebarStructureItem,
  SidebarStructureSection,
} from './structure'

/** 主控制台侧边栏的四个固定分组（与后端 setting.SidebarSections 对应）。 */
const SECTIONS: Array<{ id: string; labelKey: string }> = [
  { id: 'chat', labelKey: 'Chat area' },
  { id: 'general', labelKey: 'General area' },
  { id: 'personal', labelKey: 'Personal area' },
  { id: 'admin', labelKey: 'Admin area' },
]

/** 系统设置侧边栏只有一个分组（与后端 setting.SidebarSectionSystemSettings 对应）。 */
const SYSTEM_SECTIONS: Array<{ id: string; labelKey: string }> = [
  { id: 'system-settings', labelKey: 'System settings menu' },
]

/** 生成本地唯一 id（后端要求 id 唯一且仅限字母数字连字符）。 */
function makeId(prefix: string): string {
  return `${prefix}-${Math.random().toString(36).slice(2, 8)}`
}

function emptySection(id: string): SidebarStructureSection {
  return { id, items: [] }
}

type EditingItem = {
  sectionId: string
  parentId: string | null
  item: SidebarStructureItem
}

/**
 * 侧边栏结构编辑器（spec 182）。
 *
 * 管理员在这里增删改母项与子项、改名、换图标、调顺序。保存后写入
 * option sidebar_structure，前端按分组覆盖内置导航。
 */
export function SidebarStructureEditor({
  scope = 'main',
  saveRef,
}: {
  /** main = 主控制台侧边栏；system = 系统设置内层侧边栏。 */
  scope?: SidebarScope
  /** 页面级保存按钮通过这里提交当前结构。 */
  saveRef?: RefObject<(() => Promise<void>) | null>
} = {}) {
  const { t } = useTranslation()
  const sectionsConfig = scope === 'system' ? SYSTEM_SECTIONS : SECTIONS
  const queryClient = useQueryClient()
  const [sections, setSections] = useState<SidebarStructureSection[]>([])
  const [editing, setEditing] = useState<EditingItem | null>(null)
  const [loaded, setLoaded] = useState(false)

  // 初始值：优先用后端保存的结构；没有则用默认结构，
  // 这样管理员第一次进来就能看到「现状」并在其上调整。
  const builtinStructure = useMemo(
    () =>
      scope === 'system'
        ? getDefaultSystemSettingsStructure()
        : DEFAULT_SIDEBAR_STRUCTURE,
    [scope]
  )

  useEffect(() => {
    let cancelled = false
    void getSidebarStructureFor(scope).then(
      (structure: SidebarStructure | null) => {
        if (cancelled) return
        if (structure && structure.sections?.length) {
          setSections(
            sectionsConfig.map((section: { id: string; labelKey: string }) => {
              const found: SidebarStructureSection | undefined =
                structure.sections?.find(
                  (item: SidebarStructureSection) => item.id === section.id
                )
              return found ?? emptySection(section.id)
            })
          )
        } else {
          setSections(builtinStructure)
        }
        setLoaded(true)
      }
    )
    return () => {
      cancelled = true
    }
    // 只在首次挂载时取一次，后续由本地 state 维护
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const saveMutation = useMutation<
    { success: boolean; message?: string },
    Error,
    SidebarStructure
  >({
    mutationFn: (structure: SidebarStructure) =>
      saveSidebarStructureFor(scope, structure),
    onSuccess: (result) => {
      if (result.success) {
        toast.success(t('Sidebar structure saved'))
        void queryClient.invalidateQueries({ queryKey: ['sidebar-structure'] })
        void queryClient.invalidateQueries({ queryKey: ['status'] })
      } else {
        toast.error(result.message || t('Failed to save sidebar structure'))
      }
    },
    onError: (error) => toast.error((error as Error).message),
  })

  const updateSection = useCallback(
    (
      sectionId: string,
      updater: (items: SidebarStructureItem[]) => SidebarStructureItem[]
    ) => {
      setSections((prev: SidebarStructureSection[]) =>
        prev.map((section: SidebarStructureSection) =>
          section.id === sectionId
            ? { ...section, items: updater(section.items) }
            : section
        )
      )
    },
    []
  )

  const moveItem = useCallback(
    (sectionId: string, index: number, delta: number) => {
      updateSection(sectionId, (items) => {
        const next = [...items]
        const target = index + delta
        if (target < 0 || target >= next.length) return items
        const [moved] = next.splice(index, 1)
        next.splice(target, 0, moved)
        return next
      })
    },
    [updateSection]
  )

  const removeItem = useCallback(
    (sectionId: string, parentId: string | null, itemId: string) => {
      updateSection(sectionId, (items) => {
        if (parentId) {
          return items.map((item) =>
            item.id === parentId
              ? {
                  ...item,
                  items: (item.items ?? []).filter(
                    (child) => child.id !== itemId
                  ),
                }
              : item
          )
        }
        return items.filter((item) => item.id !== itemId)
      })
    },
    [updateSection]
  )

  const addParent = useCallback(
    (sectionId: string) => {
      const item: SidebarStructureItem = {
        id: makeId('item'),
        title: t('New parent item'),
        items: [],
      }
      updateSection(sectionId, (items) => [...items, item])
    },
    [t, updateSection]
  )

  const addChild = useCallback(
    (sectionId: string, parentId: string) => {
      const item: SidebarStructureItem = {
        id: makeId('sub'),
        title: t('New sub item'),
        url: '/',
        icon: 'blocks',
      }
      updateSection(sectionId, (items) =>
        items.map((parent) =>
          parent.id === parentId
            ? { ...parent, items: [...(parent.items ?? []), item] }
            : parent
        )
      )
    },
    [t, updateSection]
  )

  const applyEdit = useCallback((edit: EditingItem) => {
    setSections((prev: SidebarStructureSection[]) =>
      prev.map((section: SidebarStructureSection) => {
        if (section.id !== edit.sectionId) return section
        if (!edit.parentId) {
          return {
            ...section,
            items: section.items.map((item: SidebarStructureItem) =>
              item.id === edit.item.id ? { ...item, ...edit.item } : item
            ),
          }
        }
        return {
          ...section,
          items: section.items.map((parent) =>
            parent.id === edit.parentId
              ? {
                  ...parent,
                  items: (parent.items ?? []).map(
                    (child: SidebarStructureItem) =>
                      child.id === edit.item.id
                        ? { ...child, ...edit.item, parent_id: parent.id }
                        : child
                  ),
                }
              : parent
          ),
        }
      })
    )
    setEditing(null)
  }, [])

  const resetToBuiltin = useCallback(() => {
    setSections(builtinStructure)
    toast.success(t('Sidebar structure reset to defaults'))
  }, [builtinStructure, t])

  const saveStructure = useCallback(async () => {
    try {
      await saveMutation.mutateAsync({ sections })
    } catch {
      // onError already shows the user-facing toast.
    }
  }, [saveMutation, sections])

  useEffect(() => {
    if (!saveRef) return
    saveRef.current = saveStructure
    return () => {
      if (saveRef.current === saveStructure) saveRef.current = null
    }
  }, [saveRef, saveStructure])

  const handleSave = () => {
    void saveStructure()
  }

  if (!loaded) return null

  return (
    <TitledCard
      title={t('Sidebar structure')}
      description={t(
        'Customize parent items, sub items, icons and order. Changes apply to the sidebar for every user.'
      )}
      icon={<GripVertical className='h-4 w-4' />}
      iconTone='chart-1'
      disableHoverEffect
      headerClassName='p-2.5 sm:p-3 sm:!pb-3'
      contentClassName='p-2 sm:p-3'
      titleClassName='text-sm sm:text-base'
      descriptionClassName='text-[11px] sm:text-xs'
    >
      <div className='space-y-3'>
        {sectionsConfig.map((section) => {
          const current: SidebarStructureSection | undefined = sections.find(
            (item) => item.id === section.id
          )
          const items: SidebarStructureItem[] = current?.items ?? []
          return (
            <div key={section.id} className='space-y-1.5'>
              <div className='flex items-center justify-between gap-2'>
                <span className='text-xs font-semibold'>
                  {t(section.labelKey)}
                </span>
                <div className='flex items-center gap-2'>
                  <Button
                    type='button'
                    variant='outline'
                    size='sm'
                    onClick={() => addParent(section.id)}
                  >
                    <Plus className='mr-1 h-3.5 w-3.5' />
                    {t('Add parent item')}
                  </Button>
                </div>
              </div>

              {items.length === 0 ? (
                <p className='text-muted-foreground rounded-md border border-dashed p-2 text-[11px]'>
                  {t(
                    'This section uses the default navigation. Add a parent item to override it.'
                  )}
                </p>
              ) : (
                <div className='divide-y rounded-md border'>
                  {items.map((item, index) => (
                    <div key={item.id} className='px-2 py-1.5'>
                      <div className='flex items-center gap-2'>
                        <div className='flex flex-col'>
                          <Button
                            type='button'
                            variant='ghost'
                            size='icon-sm'
                            className='h-6 w-6'
                            disabled={index === 0}
                            onClick={() => moveItem(section.id, index, -1)}
                            aria-label={t('Move up')}
                          >
                            <ChevronUp className='h-3.5 w-3.5' />
                          </Button>
                          <Button
                            type='button'
                            variant='ghost'
                            size='icon-sm'
                            className='h-6 w-6'
                            disabled={index === items.length - 1}
                            onClick={() => moveItem(section.id, index, 1)}
                            aria-label={t('Move down')}
                          >
                            <ChevronDown className='h-3.5 w-3.5' />
                          </Button>
                        </div>
                        {resolveSidebarIcon(item.icon) &&
                          (() => {
                            const Icon = resolveSidebarIcon(item.icon)
                            return (
                              <Icon className='text-muted-foreground h-4 w-4' />
                            )
                          })()}
                        <span className='min-w-0 flex-1 truncate text-xs font-medium'>
                          {item.title}
                        </span>
                        <Button
                          type='button'
                          variant='ghost'
                          size='icon-sm'
                          onClick={() =>
                            setEditing({
                              sectionId: section.id,
                              parentId: null,
                              item: { ...item },
                            })
                          }
                          aria-label={t('Edit')}
                        >
                          <Pencil className='h-3.5 w-3.5' />
                        </Button>
                        <Button
                          type='button'
                          variant='ghost'
                          size='icon-sm'
                          onClick={() => removeItem(section.id, null, item.id)}
                          aria-label={t('Delete')}
                        >
                          <Trash2 className='h-3.5 w-3.5' />
                        </Button>
                      </div>

                      {/* 子项列表 */}
                      <div className='mt-1 space-y-0.5 pl-7'>
                        {(item.items ?? []).map(
                          (child: SidebarStructureItem, childIndex: number) => (
                            <div
                              key={child.id}
                              className='flex items-center gap-1.5'
                            >
                              <div className='flex flex-col'>
                                <Button
                                  type='button'
                                  variant='ghost'
                                  size='icon-sm'
                                  className='h-5 w-5'
                                  disabled={childIndex === 0}
                                  onClick={() => {
                                    const next = [...(item.items ?? [])]
                                    const [moved] = next.splice(childIndex, 1)
                                    next.splice(childIndex - 1, 0, moved)
                                    updateSection(section.id, (items) =>
                                      items.map((parent) =>
                                        parent.id === item.id
                                          ? { ...parent, items: next }
                                          : parent
                                      )
                                    )
                                  }}
                                  aria-label={t('Move up')}
                                >
                                  <ChevronUp className='h-3 w-3' />
                                </Button>
                                <Button
                                  type='button'
                                  variant='ghost'
                                  size='icon-sm'
                                  className='h-5 w-5'
                                  disabled={
                                    childIndex === (item.items ?? []).length - 1
                                  }
                                  onClick={() => {
                                    const next = [...(item.items ?? [])]
                                    const [moved] = next.splice(childIndex, 1)
                                    next.splice(childIndex + 1, 0, moved)
                                    updateSection(section.id, (items) =>
                                      items.map((parent) =>
                                        parent.id === item.id
                                          ? { ...parent, items: next }
                                          : parent
                                      )
                                    )
                                  }}
                                  aria-label={t('Move down')}
                                >
                                  <ChevronDown className='h-3 w-3' />
                                </Button>
                              </div>
                              {(() => {
                                const Icon = resolveSidebarIcon(child.icon)
                                return (
                                  <Icon className='text-muted-foreground h-3.5 w-3.5' />
                                )
                              })()}
                              <span className='min-w-0 flex-1 truncate text-[11px]'>
                                {child.title}
                              </span>
                              <span className='text-muted-foreground max-w-40 truncate text-[11px]'>
                                {child.url}
                              </span>
                              <Button
                                type='button'
                                variant='ghost'
                                size='icon-sm'
                                onClick={() =>
                                  setEditing({
                                    sectionId: section.id,
                                    parentId: item.id,
                                    item: { ...child },
                                  })
                                }
                                aria-label={t('Edit')}
                              >
                                <Pencil className='h-3 w-3' />
                              </Button>
                              <Button
                                type='button'
                                variant='ghost'
                                size='icon-sm'
                                onClick={() =>
                                  removeItem(section.id, item.id, child.id)
                                }
                                aria-label={t('Delete')}
                              >
                                <Trash2 className='h-3 w-3' />
                              </Button>
                            </div>
                          )
                        )}
                        <Button
                          type='button'
                          variant='ghost'
                          size='sm'
                          className='h-6 text-[11px]'
                          onClick={() => addChild(section.id, item.id)}
                        >
                          <Plus className='mr-1 h-3 w-3' />
                          {t('Add sub item')}
                        </Button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )
        })}

        <div className='flex flex-wrap justify-end gap-2'>
          <Button
            type='button'
            variant='outline'
            onClick={resetToBuiltin}
            disabled={saveMutation.isPending}
          >
            <RotateCcw className='mr-2 h-4 w-4' />
            {t('Reset to defaults')}
          </Button>
          <Button
            type='button'
            onClick={handleSave}
            disabled={saveMutation.isPending}
          >
            {saveMutation.isPending
              ? t('Saving...')
              : t('Save sidebar structure')}
          </Button>
        </div>
      </div>

      {editing ? (
        <ItemEditDialog
          editing={editing}
          onCancel={() => setEditing(null)}
          onApply={applyEdit}
        />
      ) : null}
    </TitledCard>
  )
}

/** 单个条目编辑弹窗：标题、地址、图标。 */
function ItemEditDialog(props: {
  editing: EditingItem
  onCancel: () => void
  onApply: (edit: EditingItem) => void
}) {
  const { t } = useTranslation()
  const { editing } = props
  const [title, setTitle] = useState(editing.item.title)
  const [url, setUrl] = useState(editing.item.url ?? '')
  const [icon, setIcon] = useState(editing.item.icon ?? 'blocks')

  const isChild = editing.parentId !== null

  return (
    <div className='fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4'>
      <div className='bg-background w-full max-w-md space-y-4 rounded-lg border p-5 shadow-lg'>
        <h3 className='text-sm font-semibold'>
          {isChild ? t('Edit sub item') : t('Edit parent item')}
        </h3>
        <div className='space-y-1.5'>
          <Label htmlFor='sidebar-item-title'>{t('Title')}</Label>
          <Input
            id='sidebar-item-title'
            value={title}
            onChange={(e) => setTitle(e.target.value)}
          />
        </div>
        <div className='space-y-1.5'>
          <Label htmlFor='sidebar-item-url'>{t('Path')}</Label>
          <Input
            id='sidebar-item-url'
            value={url}
            placeholder='/dashboard/overview'
            onChange={(e) => setUrl(e.target.value)}
          />
          <p className='text-muted-foreground text-xs'>
            {t('Must be an internal path starting with /')}
          </p>
        </div>
        <div className='space-y-1.5'>
          <Label htmlFor='sidebar-item-icon'>{t('Icon')}</Label>
          <Select value={icon} onValueChange={(v) => setIcon(v ?? 'blocks')}>
            <SelectTrigger id='sidebar-item-icon' className='w-full'>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {SIDEBAR_ICON_CHOICES.map(
                (choice: { name: string; label: string }) => {
                  const Icon = resolveSidebarIcon(choice.name)
                  return (
                    <SelectItem key={choice.name} value={choice.name}>
                      <span className='flex items-center gap-2'>
                        <Icon className='h-3.5 w-3.5' />
                        {t(choice.label)}
                      </span>
                    </SelectItem>
                  )
                }
              )}
            </SelectContent>
          </Select>
        </div>
        <div className='flex justify-end gap-2'>
          <Button type='button' variant='outline' onClick={props.onCancel}>
            {t('Cancel')}
          </Button>
          <Button
            type='button'
            onClick={() =>
              props.onApply({
                ...editing,
                item: {
                  ...editing.item,
                  title: title.trim(),
                  url: url.trim(),
                  icon,
                },
              })
            }
          >
            {t('Save')}
          </Button>
        </div>
      </div>
    </div>
  )
}
