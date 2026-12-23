import { resolveIcon } from '../../components/icons'
import { SESSION_OPEN_MODE_LABELS, SESSION_OPEN_MODES, useSessionOpenMode } from '../../data/session-open-mode'
import { useT } from '../../i18n'
import { useBackendHas } from '../../platform/backend-capabilities'
import { openPlacementOf, setItemPlacement } from '../../stage/entries'
import { APPS_ITEM_ID, SETTINGS_ITEM_ID, STAGE_ITEMS } from '../../stage/items'
import { useStageStore } from '../../stage/store'
import { OPEN_PLACEMENT_CHOICES, placementKey } from '../../stage/types'
import { NativeSelect, NativeSelectOption } from '../../ui/NativeSelect'
import { Segmented } from '../../ui/Segmented'
import { Section } from './Section'
import own from './OpenPage.module.css'
import s from './Settings.module.css'

const FIXED: readonly string[] = [APPS_ITEM_ID, SETTINGS_ITEM_ID]

export function OpenPage() {
  const t = useT()
  const has = useBackendHas()
  const memory = useStageStore((st) => st.memory)
  const mode = useSessionOpenMode((st) => st.mode)
  const setMode = useSessionOpenMode((st) => st.setMode)
  const items = STAGE_ITEMS.filter((item) => !FIXED.includes(item.id) && has(item.requires, item.nextOnly))

  return (
    <Section titleKey="place.title">
      <div className={own.rows}>
        {items.map((item) => {
          const Icon = resolveIcon(item.icon)
          return (
            <div key={item.id} className={own.row}>
              <Icon className={own.icon} strokeWidth={1.75} aria-hidden="true" />
              <span className={own.name}>{t(item.titleKey)}</span>
              <NativeSelect
                size="sm"
                aria-label={t('place.titleOf', { name: t(item.titleKey) })}
                data-testid={`open-place-${item.id}`}
                value={placementKey(openPlacementOf(memory, item.id))}
                onChange={(e) => {
                  const choice = OPEN_PLACEMENT_CHOICES.find((one) => one.key === e.currentTarget.value)
                  if (choice) setItemPlacement(item.id, choice.placement)
                }}
              >
                {OPEN_PLACEMENT_CHOICES.map((choice) => (
                  <NativeSelectOption key={choice.key} value={choice.key}>
                    {t(choice.labelKey)}
                  </NativeSelectOption>
                ))}
              </NativeSelect>
            </div>
          )
        })}
      </div>
      <div className={s.settingRow}>
        <div>
          <div className={s.settingRowLabel}>{t('sessions.openMode')}</div>
          <div className={s.settingRowHint}>{t('sessions.openModeHint')}</div>
        </div>
        <Segmented
          options={SESSION_OPEN_MODES.map((value) => ({ value, label: t(SESSION_OPEN_MODE_LABELS[value]) }))}
          value={mode}
          onChange={setMode}
          label={t('sessions.openMode')}
        />
      </div>
    </Section>
  )
}
