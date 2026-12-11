
export type TitleTip = string | { path: string; dir?: boolean }

export function titleTipText(tip: TitleTip | undefined): string | undefined {
  if (tip === undefined) return undefined
  return typeof tip === 'string' ? tip : tip.path
}

export function sameTitleTip(a: TitleTip | undefined, b: TitleTip | undefined): boolean {
  if (a === b) return true
  if (a === undefined || b === undefined) return false
  if (typeof a === 'string' || typeof b === 'string') return false
  return a.path === b.path && a.dir === b.dir
}
