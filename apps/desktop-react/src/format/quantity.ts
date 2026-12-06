export function formatQuantity(n: number): string {
  const a = Math.abs(n)
  if (a < 1000) return String(n)
  const sign = n < 0 ? '-' : ''
  const trim = (s: string): string => (s.endsWith('.0') ? s.slice(0, -2) : s)
  const k = Math.round(a / 100) / 10
  if (k < 1000) return `${sign}${trim(k.toFixed(1))}k`
  const m = Math.round(a / 100_000) / 10
  return `${sign}${trim(m.toFixed(1))}M`
}

export function parseQuantity(raw: string): number | null {
  const m = /^(\d+(?:\.\d+)?)\s*([kKmM])?$/.exec(raw.trim().replace(/,/g, ''))
  if (!m) return null
  const unit = m[2]?.toLowerCase()
  const factor = unit === 'k' ? 1_000 : unit === 'm' ? 1_000_000 : 1
  const n = Number(m[1]) * factor
  if (!Number.isFinite(n) || !Number.isInteger(n) || n <= 0) return null
  return n
}

export function formatDuration(ms: number): string {
  const safe = Number.isFinite(ms) && ms > 0 ? ms : 0
  if (safe < 60_000) return `${(safe / 1000).toFixed(1)}s`
  const total = Math.round(safe / 1000)
  const minutes = Math.floor(total / 60)
  const seconds = total % 60
  return `${minutes}m ${String(seconds).padStart(2, '0')}s`
}

export function formatUptime(ms: number): string {
  const total = Number.isFinite(ms) && ms > 0 ? Math.floor(ms / 1000) : 0
  const days = Math.floor(total / 86_400)
  const hours = Math.floor((total % 86_400) / 3600)
  const minutes = Math.floor((total % 3600) / 60)
  if (days > 0) return `${days}d ${hours}h`
  if (hours > 0) return `${hours}h ${String(minutes).padStart(2, '0')}m`
  if (minutes > 0) return `${minutes}m`
  return `${total}s`
}

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) return '0 B'
  const units = ['B', 'KB', 'MB', 'GB']
  let value = bytes
  let unit = 0
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024
    unit += 1
  }
  const shown = unit === 0 ? String(Math.round(value)) : value.toFixed(value < 10 ? 1 : 0)
  return `${shown} ${units[unit]}`
}
