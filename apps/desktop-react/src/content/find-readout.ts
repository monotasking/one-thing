
export interface FindReadout {
  query: string
  ordinal: number
  total: number
}

export function findReadout(find: FindReadout): string | null {
  if (!find.query) return null
  if (find.total <= 0) return '0'
  return find.ordinal <= 0 ? String(find.total) : `${find.ordinal}/${find.total}`
}
