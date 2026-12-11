import { Search } from '../../components/icons'
import { ToggleGroup, ToggleGroupItem } from '../../ui/ToggleGroup'
import { useT } from '../../i18n'
import { useQuery } from '../../data/kernel'
import {
  browserSettingsQuery,
  setBrowserSearchEngineMutation,
} from '../../data/browser-settings-source'
import {
  BROWSER_SEARCH_ENGINES,
  DEFAULT_BROWSER_SEARCH_ENGINE_ID,
} from '../../browser/omnibox'
import s from './BrowserStartPage.module.css'

export function BrowserStartPage({ backdrop = false }: { backdrop?: boolean } = {}) {
  const t = useT()
  const settings = useQuery(browserSettingsQuery)
  const current = settings.data?.searchEngine ?? DEFAULT_BROWSER_SEARCH_ENGINE_ID

  return (
    <div
      className={s.start}
      data-testid="browser-start"
      data-backdrop={backdrop || undefined}
      inert={backdrop}
      aria-hidden={backdrop || undefined}
    >
      <Search className={s.glyph} strokeWidth={1.5} aria-hidden="true" />
      <p className={s.hint}>{t('browser.startHint')}</p>
      
      {!backdrop && (
      <ToggleGroup
        type="single"
        variant="outline"
        size="sm"
        value={current}
        onValueChange={(id) => {
          if (id) void setBrowserSearchEngineMutation.run(id)
        }}
        className={s.engines}
        aria-label={t('browser.startEngineSection')}
      >
        {BROWSER_SEARCH_ENGINES.map((engine) => (
          <ToggleGroupItem
            key={engine.id}
            value={engine.id}
            aria-label={t('browser.startEngine', { name: engine.name })}
            data-testid="browser-start-engine"
            data-engine-id={engine.id}
          >
            <span className={s.token} aria-hidden="true">{engine.token}</span>
            {engine.shortName}
          </ToggleGroupItem>
        ))}
      </ToggleGroup>
      )}
    </div>
  )
}
