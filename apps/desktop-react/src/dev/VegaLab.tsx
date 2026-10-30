import { EmptyLab } from './EmptyLab'
import { ItemLab } from './ItemLab'

const LABS = {
  item: ItemLab,
  empty: EmptyLab,
} as const

export function VegaLab({ name }: { name: string }) {
  const Lab = LABS[name as keyof typeof LABS] ?? ItemLab
  return <Lab />
}
