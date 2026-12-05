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

/**
 * **一条空架子的第一屏:应用清单**(2026-11-24,用户「没有 Tab 的话,可以打开一个空的,
 * 然后选择一些应用,然后打开」)。
 *
 * 右架子/底架还没有住户时,顶栏那颗钮不能什么都不做。这一种内容是那一下的落点:
 * 一格可点的应用行,点一行就把它打开。**它只从空架子进来** —— 没有 `STAGE_ITEMS`
 * 那一行,所以 Dock、快捷键、位置记忆都不认识它(判词在 `shelf-picker-ref.ts`)。
 *
 * ── 点一行打开到哪里 ──────────────────────────────────────────────────────
 * **一律落在这一栏**(2026-11-25 用户:「空 sidebar 上选一个应用,希望在该 sidebar
 * 上打开,而不是其他地方」)。普通瓦经 `openAs` 直接摆进来;启动瓦(目录 / 终端 /
 * 目录改动 / 浏览器)走它们自述的 `openIn(region)` —— 那一口是同一套打开函数多
 * 带一格显式落点,不是第二条打开路(判词在 `stage/launchers.ts`)。
 *
 * `APPS_ITEM_ID` 不列:它自己就是「所有应用」,在空架子清单里再选一次只会把管理面
 * 塞进窄栏。
 */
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

/**
 * 一行点下去,**落点就是这条边**。
 *
 * 启动瓦优先走自述的 `openIn`(它把「开在哪」递进创建那一路);还没自述那一口的
 * 启动瓦退回 `openStageItem` —— 宁可开在它自己的落点,也不要按 `panel:<id>` 摆
 * 一格不存在的内容。普通瓦用显式的 `openAs`,顺带照常写一份位置记忆。
 */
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
    // 一条边一份:右侧栏的清单与底架的清单是两格(它们的 `key` 是边名)。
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
