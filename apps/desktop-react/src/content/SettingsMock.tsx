import { useMemo } from 'react'
import { FocusScope } from '../focus/FocusScope'
import { useBackendHas } from '../platform/backend-capabilities'
import { ButtonBase } from '../ui/ButtonBase'
import { SETTINGS_PAGES, settingsPageOf, settingsPageShown } from './settings/pages'
import { useSettingsNav } from './settings/store'
import { useT } from '../i18n'
import s from './settings/Settings.module.css'

export function SettingsMock() {
  const t = useT()
  const page = useSettingsNav((st) => st.page)
  const setPage = useSettingsNav((st) => st.setPage)
  const backendHas = useBackendHas()
  const pages = useMemo(() => SETTINGS_PAGES.filter((one) => settingsPageShown(one, backendHas)), [backendHas])
  const spec = settingsPageOf(page, backendHas)

  return (
    <FocusScope scope="settings">
      {({ scopeProps }) => (
        <div {...scopeProps} className={s.settings} data-testid="settings-panel">
          <nav className={s.nav} aria-label={t('item.settings')}>
            {pages.map((one) => (
              <ButtonBase
                key={one.id}
                className={[s.navItem, one.id === spec.id ? s.navItemOn : ''].filter(Boolean).join(' ')}
                aria-current={one.id === spec.id ? 'page' : undefined}
                data-testid={`settings-nav-${one.id}`}
                onClick={() => setPage(one.id)}
              >
                {t(one.titleKey)}
              </ButtonBase>
            ))}
          </nav>
          <div
            className={s.page}
            data-layout={spec.layout}
            data-testid={`settings-page-${spec.id}`}
          >
            
            <h2 className="visually-hidden">{t(spec.titleKey)}</h2>
            {spec.layout === 'form' ? <div className={s.form}>{spec.render()}</div> : spec.render()}
          </div>
        </div>
      )}
    </FocusScope>
  )
}
