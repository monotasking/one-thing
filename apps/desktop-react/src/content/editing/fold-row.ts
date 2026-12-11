export interface FoldRow {
  readonly key: string
  readonly at: number
  readonly label: string
  readonly open: boolean
  readonly depth?: number
  readonly onToggle: () => void
}
