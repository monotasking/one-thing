import { useEffect, useMemo, useRef } from 'react'
import { FocusScope } from '../focus/FocusScope'
import { focusElement } from '../focus/target'
import { useBackendHas } from '../platform/backend-capabilities'
import { Button } from '../ui/Button'
import { ButtonBase } from '../ui/ButtonBase'
import { ChevronLeft, ChevronRight } from '../components/icons'
import { SETTINGS_PAGES, SETTINGS_PAGE_GROUPS, settingsPageOf, settingsPageShown } from './settings/pages'
import { useSettingsNav, type SettingsView } from './settings/store'
import { useT } from '../i18n'
import s from './settings/SettingsLayout.module.css'

const LANDING: Readonly<Record<SettingsView, string>> = {
  nav: 'nav [aria-current]',
  page: '[data-settings-back] button',
  detail: '[data-settings-back] button',
}

export function SettingsMock() {
  const t = useT()
  const page = useSettingsNav((st) => st.page)
  const view = useSettingsNav((st) => st.view)
  const setPage = useSettingsNav((st) => st.setPage)
  const setView = useSettingsNav((st) => st.setView)
  const backendHas = useBackendHas()
  const frameRef = useRef<HTMLDivElement>(null)
  const shownBefore = useRef({ page, view })
  const groups = useMemo(
    () =>
      SETTINGS_PAGE_GROUPS.map((group) => SETTINGS_PAGES.filter((one) => one.group === group && settingsPageShown(one, backendHas)))
        .filter((pages) => pages.length > 0),
    [backendHas],
  )
  const spec = settingsPageOf(page, backendHas)

  useEffect(() => {
    const before = shownBefore.current
    shownBefore.current = { page, view }
    if (before.page === page && before.view === view) return
    const backToList = before.view === 'detail' && view === 'page' && before.page === page
    const target = frameRef.current?.querySelector<HTMLElement>(backToList ? '[data-roster-item][aria-current]' : LANDING[view])
    const oneScreen = frameRef.current?.querySelector('[data-settings-back]')
    if (view === 'nav' || (oneScreen && getComputedStyle(oneScreen).display !== 'none')) focusElement(target)
  }, [page, view])

  return (
    <FocusScope scope="settings">
      {({ scopeProps }) => (
        <div {...scopeProps} className={s.settings} data-testid="settings-panel">
          <div ref={frameRef} className={s.frame} data-view={view}>
            <div className={s.navPane}>
              <nav className={s.nav} aria-label={t('item.settings')}>
                {groups.map((pages) => (
                  <div key={pages[0]!.group} className={s.navGroup}>
                    {pages.map((one) => (
                      <ButtonBase
                        key={one.id}
                        className={s.navItem}
                        aria-current={one.id === spec.id ? 'page' : undefined}
                        data-testid={`settings-nav-${one.id}`}
                        onClick={() => setPage(one.id)}
                      >
                        <one.icon className={s.navIcon} strokeWidth={1.75} aria-hidden="true" />
                        <span className={s.navText}>{t(one.titleKey)}</span>
                        <ChevronRight className={s.navGo} strokeWidth={1.75} aria-hidden="true" />
                      </ButtonBase>
                    ))}
                  </div>
                ))}
              </nav>
            </div>
            <div className={s.main}>
              <div className={s.back} data-settings-back="">
                <Button variant="ghost" data-testid="settings-back" onClick={() => setView(view === 'detail' ? 'page' : 'nav')}>
                  <ChevronLeft strokeWidth={1.75} aria-hidden="true" />
                  {view === 'detail' ? t(spec.titleKey) : t('item.settings')}
                </Button>
              </div>
              <div key={spec.id} className={s.page} data-layout={spec.layout} data-testid={`settings-page-${spec.id}`}>
                {spec.layout === 'form' ? (
                  <>
                    <h2 className="visually-hidden">{t(spec.titleKey)}</h2>
                    <div className={s.legacyForm}>{spec.render()}</div>
                  </>
                ) : (
                  spec.render()
                )}
              </div>
            </div>
          </div>
        </div>
      )}
    </FocusScope>
  )
}
