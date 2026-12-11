import { useMemo } from 'react'
import { resolveIcon } from '../../components/icons'
import { t, useT } from '../../i18n'
import { useBackendHas } from '../../platform/backend-capabilities'
import { stageLauncherOf } from '../../stage/launchers'
import { APPS_ITEM_ID, STAGE_ITEMS } from '../../stage/items'
import { openStageItem } from '../../stage/open-item'
import { useStageStore } from '../../stage/store'
import { edgeRegion } from '../../workbench/regions'
import type { ShelfSide } from '../../stage/types'
import { Item, ItemContent, ItemGroup, ItemMedia, ItemTitle } from '../../ui/Item'
import { registerContentKind } from '../../workbench/kinds'
import type { ContentRef } from '../../workbench/kinds'
import { SHELF_PICKER_KIND, shelfPickerSideOf } from './shelf-picker-ref'
import s from './ShelfAppPicker.module.css'

export function ShelfAppPicker({ side }: { side: ShelfSide }) {
  const t = useT()
  const backendHas = useBackendHas()
  const items = useMemo(
    () =>
      STAGE_ITEMS.filter(
        (item) => item.id !== APPS_ITEM_ID && backendHas(item.requires, item.nextOnly),
      ),
    [backendHas],
  )

  return (
    <div className={s.panel} data-testid="shelf-app-picker">
      <p className={s.hint}>{t('shelf.pickAppHint')}</p>
      <ItemGroup>
        {items.map((item) => {
          const name = t(item.titleKey)
          const Icon = resolveIcon(item.icon)
          return (
            <Item
              key={item.id}
              variant="outline"
              size="sm"
              onClick={() => openInShelf(item.id, side)}
              label={t('apps.open', { name })}
              data-testid={`shelf-app-${item.id}`}
              buttonTestId={`shelf-app-open-${item.id}`}
            >
              <ItemMedia variant="icon">
                <Icon strokeWidth={1.75} aria-hidden="true" />
              </ItemMedia>
              <ItemContent>
                <ItemTitle>{name}</ItemTitle>
              </ItemContent>
            </Item>
          )
        })}
      </ItemGroup>
    </div>
  )
}

function openInShelf(id: string, side: ShelfSide): void {
  const launcher = stageLauncherOf(id)
  if (launcher) {
    if (launcher.openIn) launcher.openIn(edgeRegion(side))
    else openStageItem(id)
    return
  }
  useStageStore.getState().openAs(id, { kind: 'edge', side })
}

registerContentKind(
  {
    id: SHELF_PICKER_KIND,
    singleton: true,
    level: 'space',
    exists: (ref: ContentRef) => shelfPickerSideOf(ref) !== null,
    title: () => ({ text: t('shelf.pickApp') }),
    icon: () => 'LayoutGrid',
    render: (ref: ContentRef) => {
      const side = shelfPickerSideOf(ref)
      return side ? <ShelfAppPicker side={side} /> : null
    },
  },
  import.meta.hot,
)
