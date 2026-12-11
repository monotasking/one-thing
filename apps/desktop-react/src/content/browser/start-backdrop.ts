
export type BrowserBodyPhase = 'start' | 'warming' | 'live'

export function browserBodyPhase(
  row: { url: string; loading: boolean } | undefined,
  settledOnce: boolean,
): BrowserBodyPhase {
  if (settledOnce) return 'live'
  if (!row) return 'start'
  if (!row.url && !row.loading) return 'start'
  return 'warming'
}
