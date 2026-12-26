import { openEntryMenu } from '../components/entries/entry-menu'
import { resolveIcon } from '../components/icons'
import { useT } from '../i18n'
import { useBackendHas } from '../platform/backend-capabilities'
import { openFromApps } from '../stage/entries'
import { APPS_ITEM_ID, fixedPlacementOf, STAGE_ITEMS } from '../stage/items'
import { ButtonBase } from '../ui/ButtonBase'
import s from './AppsPanel.module.css'

export function AppsPanel() {
  return <AppsGrid testId="apps-panel" onOpen={openFromApps} />
}

export function AppsGrid({ testId, hint, seatable = false, onOpen }: { testId: string; hint?: string; seatable?: boolean; onOpen: (itemId: string) => void }) {
  const t = useT()
  const has = useBackendHas()
  const items = STAGE_ITEMS.filter((item) => item.id !== APPS_ITEM_ID && !(seatable && fixedPlacementOf(item.id)) && has(item.requires, item.nextOnly))
  return (
    <div className={s.panel} data-testid={testId}>
      <div className={s.content}>
        {hint !== undefined && <p className={s.hint}>{hint}</p>}
        <div className={s.grid}>
          {items.map((item) => {
            const Icon = resolveIcon(item.icon)
            return (
              <ButtonBase
                key={item.id}
                className={s.app}
                data-testid={`apps-row-${item.id}`}
                onClick={() => onOpen(item.id)}
                onContextMenu={(e) => {
                  e.preventDefault()
                  openEntryMenu({ target: { kind: 'item', itemId: item.id }, x: e.clientX, y: e.clientY })
                }}
              >
                <span className={s.face}>
                  <Icon className={s.icon} strokeWidth={1.5} aria-hidden="true" />
                </span>
                <span className={s.name}>{t(item.titleKey)}</span>
              </ButtonBase>
            )
          })}
        </div>
      </div>
    </div>
  )
}
