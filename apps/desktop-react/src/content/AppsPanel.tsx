import { useMemo } from 'react'
import { useStageStore } from '../stage/store'
import { useBackendHas } from '../platform/backend-capabilities'
import { openStageItem } from '../stage/open-item'
import { STAGE_ITEMS } from '../stage/items'
import { isItemHidden } from '../stage/transitions'
import { resolveIcon } from '../components/icons'
import { Item, ItemActions, ItemContent, ItemGroup, ItemMedia, ItemTitle } from '../ui/Item'
import { Switch } from '../ui/Switch'
import { useT } from '../i18n'
import s from './AppsPanel.module.css'

export function AppsPanel() {
  const t = useT()
  const hiddenItems = useStageStore((st) => st.hiddenItems)
  const setItemHidden = useStageStore((st) => st.setItemHidden)
  const backendHas = useBackendHas()
  const items = useMemo(() => STAGE_ITEMS.filter((item) => backendHas(item.requires, item.nextOnly)), [backendHas])
  const hiddenCount = items.filter((item) => isItemHidden(hiddenItems, item.id)).length

  return (
    <div className={s.panel} data-testid="apps-panel">
      
      <div className={s.head}>
        <p className={s.subtitle}>{t('apps.subtitle')}</p>
        
        {hiddenCount > 0 && (
          <span className={s.count}>{t('apps.hiddenCount', { count: hiddenCount })}</span>
        )}
      </div>

      <ItemGroup>
        {items.map((item) => {
          const name = t(item.titleKey)
          const Icon = resolveIcon(item.icon)
          const hidden = isItemHidden(hiddenItems, item.id)
          const locked = item.alwaysInDock === true
          return (
            <Item
              key={item.id}
              variant="outline"
              size="sm"
              data-testid={`apps-row-${item.id}`}
              onClick={() => openStageItem(item.id)}
              label={t('apps.open', { name })}
            >
              <ItemMedia variant="icon">
                <Icon strokeWidth={1.75} aria-hidden="true" />
              </ItemMedia>
              <ItemContent>
                <ItemTitle>{name}</ItemTitle>
              </ItemContent>
              <ItemActions>
                {locked && <span className={s.note}>{t('apps.alwaysInDock')}</span>}
                <Switch
                  checked={!hidden}
                  disabled={locked}
                  onChange={(on) => setItemHidden(item.id, !on)}
                  label={t('apps.showRow', { name })}
                />
              </ItemActions>
            </Item>
          )
        })}
      </ItemGroup>
    </div>
  )
}
