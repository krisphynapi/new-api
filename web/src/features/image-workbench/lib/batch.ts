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
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'

import { createImageTask, getImageTasks } from '@/features/image-generator/api'
import type { ImageTask } from '@/features/image-generator/types'

/**
 * 批量提示词解析（spec 242）。
 *
 * 支持两种输入：
 *   1. 一行一条（默认）
 *   2. 用空行 / `---` 分隔的「多行块」——每一块整体作为一条提示词
 */
export function parseBatchPrompts(raw: string, mode: 'lines' | 'blocks') {
  const text = raw.replaceAll('\r\n', '\n')
  if (mode === 'lines') {
    return text
      .split('\n')
      .map((line) => line.trim())
      .filter((line) => line.length > 0)
  }
  return text
    .split(/\n\s*\n+|\n\s*---\s*\n/)
    .map((block) => block.trim())
    .filter((block) => block.length > 0)
}

export interface BatchSubmitOptions {
  group: string
  tokenId: number
  taskType: string
  model: string
  size: string
  quality: string
  n: number
  /** 并发上限：同时在途的提交数，避免打满站内并发池导致 429。 */
  concurrency?: number
  /** 每条提示词的提交间隔（毫秒），进一步限速。 */
  intervalMs?: number
  /** 参考图（spec246）：有值时走图生图/参考图。 */
  referenceImages?: string[]
  /** 蒙版（spec249）：局部重绘时与参考图一起提交。 */
  maskImage?: string
  /** 随机种子（spec249）：用于复现同一次生成。 */
  seed?: string
  onProgress?: (submitted: number, total: number) => void
  onTaskCreated?: (taskId: number, prompt: string) => void
  onError?: (message: string) => void
}

/**
 * 批量提交生图任务（spec 242）。
 *
 * 任务本身由服务端异步执行；这里只负责「按节奏把一批提示词送进去」，
 * 并把提交进度实时回传给界面。
 */
export async function submitBatchPrompts(
  prompts: string[],
  options: BatchSubmitOptions
): Promise<{ submitted: number; failed: number }> {
  const concurrency = Math.max(1, Math.min(8, options.concurrency ?? 2))
  const intervalMs = Math.max(0, options.intervalMs ?? 250)
  let submitted = 0
  let failed = 0
  let cursor = 0
  let lastSubmitAt = 0

  const worker = async () => {
    while (true) {
      const index = cursor
      cursor += 1
      if (index >= prompts.length) return
      const prompt = prompts[index]
      if (!prompt) continue

      // 限速：保证两次提交之间至少间隔 intervalMs。
      const now = Date.now()
      const wait = lastSubmitAt + intervalMs - now
      if (wait > 0) await new Promise((resolve) => setTimeout(resolve, wait))
      lastSubmitAt = Date.now()

      try {
        const res = await createImageTask({
          group: options.group,
          token_id: options.tokenId,
          task_type: options.taskType,
          model: options.model,
          prompt,
          size: options.size,
          quality: options.quality,
          n: options.n,
          ...(options.referenceImages?.length
            ? { reference_images: options.referenceImages }
            : {}),
          ...(options.maskImage ? { mask_image: options.maskImage } : {}),
          ...(options.seed ? { seed: options.seed } : {}),
        })
        if (res?.success) {
          submitted += 1
          if (res.id) options.onTaskCreated?.(res.id, prompt)
        } else {
          failed += 1
          options.onError?.(prompt)
        }
      } catch {
        failed += 1
        options.onError?.(prompt)
      }
      options.onProgress?.(submitted + failed, prompts.length)
    }
  }

  const workers = Array.from(
    { length: Math.min(concurrency, prompts.length) },
    () => worker()
  )
  await Promise.all(workers)
  return { submitted, failed }
}

/** 工作台画布的一条记录：任务 + 触发它的提示词。 */
export interface WorkbenchItem {
  task: ImageTask
  prompt: string
}

export interface UseWorkbenchCanvasResult {
  items: WorkbenchItem[]
  isLoading: boolean
  /** 仍有更早任务未加载时为 true（总数 > 已加载条数）。 */
  hasMore: boolean
  /** 加载下一页更早的任务；返回是否加载到新数据。 */
  loadMore: () => Promise<void>
  refresh: () => Promise<void>
  removeTask: (id: number) => void
}

/**
 * 工作台画布数据：把服务端任务与本地提示词对应起来，持续轮询刷新。
 *
 * 提示词来源：调用方传入的 promptMap（批次记录，存在 localStorage），
 * 这样刷新页面后画布仍能显示每张图对应的提示词。
 */
export function useWorkbenchCanvas(
  promptMap: Map<number, string>
): UseWorkbenchCanvasResult {
  const [tasks, setTasks] = useState<ImageTask[]>([])
  const [isLoading, setIsLoading] = useState(true)
  const [total, setTotal] = useState(0)
  const mounted = useRef(true)
  const tasksRef = useRef<ImageTask[]>([])
  tasksRef.current = tasks

  const refresh = useCallback(async () => {
    try {
      // 轮询只刷新当前已加载的任务，避免每次轮询把分页窗口重置回第一页。
      const res = await getImageTasks({
        start: 0,
        num: Math.max(50, tasksRef.current.length),
      })
      if (!mounted.current) return
      const list = (res?.data ?? []).filter(
        (task) => task.media_type !== 'audio' && task.media_type !== 'video'
      )
      setTasks(list)
      setTotal(res?.total ?? 0)
    } catch {
      // 忽略轮询错误
    } finally {
      if (mounted.current) setIsLoading(false)
    }
  }, [])

  const loadMore = useCallback(async () => {
    try {
      const nextNum = tasksRef.current.length + 50
      const res = await getImageTasks({ start: 0, num: nextNum })
      if (!mounted.current) return
      const list = (res?.data ?? []).filter(
        (task) => task.media_type !== 'audio' && task.media_type !== 'video'
      )
      setTasks(list)
      setTotal(res?.total ?? 0)
    } catch {
      // 忽略加载错误
    }
  }, [])

  useEffect(() => {
    mounted.current = true
    void refresh()
    const timer = window.setInterval(() => {
      void refresh()
    }, 4000)
    return () => {
      mounted.current = false
      window.clearInterval(timer)
    }
  }, [refresh])

  const items = useMemo<WorkbenchItem[]>(
    () => tasks.map((task) => ({ task, prompt: promptMap.get(task.id) ?? '' })),
    [tasks, promptMap]
  )

  const removeTask = useCallback((id: number) => {
    setTasks((prev) => prev.filter((task) => task.id !== id))
  }, [])

  return {
    items,
    isLoading,
    hasMore: total > tasks.length,
    loadMore,
    refresh,
    removeTask,
  }
}
