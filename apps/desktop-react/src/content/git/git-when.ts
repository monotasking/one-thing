const two = (value: number): string => String(value).padStart(2, '0')

export const DAY_MS = 86_400_000

export function startOfDay(at: number): number {
  const day = new Date(at)
  day.setHours(0, 0, 0, 0)
  return day.getTime()
}

export function shortWhen(at: number, now: number): string {
  const date = new Date(at)
  const today = new Date(now)
  if (startOfDay(at) === startOfDay(now)) return `${two(date.getHours())}:${two(date.getMinutes())}`
  const monthDay = `${two(date.getMonth() + 1)}-${two(date.getDate())}`
  return date.getFullYear() === today.getFullYear() ? monthDay : `${date.getFullYear()}-${monthDay}`
}

export function fullWhen(at: number): string {
  const date = new Date(at)
  return `${date.getFullYear()}-${two(date.getMonth() + 1)}-${two(date.getDate())} ${two(date.getHours())}:${two(date.getMinutes())}`
}
