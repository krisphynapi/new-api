export type PeriodSelection = 'day' | 'week' | 'month'

/** 页面级统计区间，unix 秒，闭区间。 */
export type CommerceRange = { start: number; end: number }

export function getCalendarPeriodRange(
  period: PeriodSelection,
  now = new Date()
): { start: Date; end: Date } {
  const start = new Date(now)
  let end = new Date(now)
  if (period === 'day') {
    start.setHours(0, 0, 0, 0)
    end.setHours(23, 59, 59, 999)
  } else if (period === 'week') {
    // Match dayjs().startOf('week'): Sunday through Saturday in local time.
    const weekStart = new Date(now)
    weekStart.setDate(weekStart.getDate() - weekStart.getDay())
    weekStart.setHours(0, 0, 0, 0)
    start.setTime(weekStart.getTime())
    end = new Date(weekStart)
    end.setDate(weekStart.getDate() + 6)
    end.setHours(23, 59, 59, 999)
  } else {
    start.setDate(1)
    start.setHours(0, 0, 0, 0)
    end.setMonth(end.getMonth() + 1, 0)
    end.setHours(23, 59, 59, 999)
  }
  return { start, end }
}
