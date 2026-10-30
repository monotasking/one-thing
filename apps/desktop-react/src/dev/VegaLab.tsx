import { AlertLab } from './AlertLab'
import { ComboboxLab } from './ComboboxLab'
import { EmptyLab } from './EmptyLab'
import { ItemLab } from './ItemLab'
import { SelectLab } from './SelectLab'
import { SeparatorLab } from './SeparatorLab'
import { ToggleGroupLab, ToggleLab } from './ToggleLab'

const LABS = {
  item: ItemLab,
  empty: EmptyLab,
  alert: AlertLab,
  separator: SeparatorLab,
  toggle: ToggleLab,
  'toggle-group': ToggleGroupLab,
  select: SelectLab,
  combobox: ComboboxLab,
} as const

export function VegaLab({ name }: { name: string }) {
  const Lab = LABS[name as keyof typeof LABS] ?? ItemLab
  return <Lab />
}
