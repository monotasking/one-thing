import { AccordionLab } from './AccordionLab'
import { AlertLab } from './AlertLab'
import { BasicsLab } from './BasicsLab'
import { CardLab } from './CardLab'
import { ComboboxLab } from './ComboboxLab'
import { CommandLab } from './CommandLab'
import { DialogLab } from './DialogLab'
import { EmptyLab } from './EmptyLab'
import { ItemLab } from './ItemLab'
import { MenuLab } from './MenuLab'
import { SegmentedLab } from './SegmentedLab'
import { SelectLab } from './SelectLab'
import { SeparatorLab } from './SeparatorLab'
import { TableLab } from './TableLab'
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
  menu: MenuLab,
  dialog: DialogLab,
  basics: BasicsLab,
  card: CardLab,
  accordion: AccordionLab,
  table: TableLab,
  command: CommandLab,
  segmented: SegmentedLab,
} as const

export function VegaLab({ name }: { name: string }) {
  const Lab = LABS[name as keyof typeof LABS] ?? ItemLab
  return <Lab />
}
