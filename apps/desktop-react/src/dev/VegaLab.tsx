import { AlertLab } from './AlertLab'
import { EmptyLab } from './EmptyLab'
import { ItemLab } from './ItemLab'
import { SeparatorLab } from './SeparatorLab'
import { ToggleGroupLab, ToggleLab } from './ToggleLab'

const LABS = {
  item: ItemLab,
  empty: EmptyLab,
  alert: AlertLab,
  separator: SeparatorLab,
  toggle: ToggleLab,
  'toggle-group': ToggleGroupLab,
} as const

export function VegaLab({ name }: { name: string }) {
  const Lab = LABS[name as keyof typeof LABS] ?? ItemLab
  return <Lab />
}
