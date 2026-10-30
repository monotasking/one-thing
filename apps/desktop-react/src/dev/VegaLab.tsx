import { AlertLab } from './AlertLab'
import { EmptyLab } from './EmptyLab'
import { ItemLab } from './ItemLab'

const LABS = {
  item: ItemLab,
  empty: EmptyLab,
  alert: AlertLab,
} as const

export function VegaLab({ name }: { name: string }) {
  const Lab = LABS[name as keyof typeof LABS] ?? ItemLab
  return <Lab />
}
