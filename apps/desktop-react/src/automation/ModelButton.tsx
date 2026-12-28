import { useEffect, useMemo, useRef, useState } from 'react'
import { ChevronDown } from '../components/icons'
import {
  buildProviderGroups,
  ensureVisibleCatalogs,
  recheckInstalledModels,
  useCatalogRecord,
  useCurrentModelSelection,
  useModelsSource,
  useProviderOptions,
  useProviderPrefs,
} from '../data/models-source'
import { useT } from '../i18n'
import { Button } from '../ui/Button'
import { Menu, MenuItem, MenuSection } from '../ui/Menu'
import s from './automation-settings.module.css'

const NEW_SESSION = ''

export function ModelButton() {
  const t = useT()
  const button = useRef<HTMLButtonElement>(null)
  const [open, setOpen] = useState(false)
  const providers = useProviderOptions(NEW_SESSION)
  const prefs = useProviderPrefs(NEW_SESSION)
  const catalogIds = useMemo(() => providers.map((provider) => provider.id), [providers])
  const catalog = useCatalogRecord(catalogIds, NEW_SESSION)
  const current = useCurrentModelSelection(NEW_SESSION)
  useEffect(() => {
    if (open) void recheckInstalledModels()
  }, [open])
  useEffect(() => {
    void ensureVisibleCatalogs(current)
  }, [current])
  const groups = useMemo(() => buildProviderGroups(providers, prefs, catalog, current).filter((group) => group.models.length > 0), [providers, prefs, catalog, current])
  if (groups.length === 0) return null
  return (
    <>
      <Button
        ref={button}
        variant="ghost"
        size="xs"
        className={s.quiet}
        data-testid="automation-model"
        aria-haspopup="menu"
        aria-expanded={open}
        onPointerDown={(event) => event.stopPropagation()}
        onClick={() => setOpen((was) => !was)}
      >
        <span className={s.text}>{current?.model || t('automation.defaultModel')}</span>
        <ChevronDown className={s.glyph} strokeWidth={1.75} aria-hidden="true" />
      </Button>
      {open && (
        <Menu
          x={0}
          y={0}
          anchor={() => button.current?.getBoundingClientRect() ?? null}
          owner={button}
          label={t('automation.model')}
          minWidth="var(--automation-menu-w)"
          onClose={() => setOpen(false)}
        >
          {groups.map((group) => (
            <div key={group.id} role="group" aria-label={group.provider || group.id}>
              <MenuSection>{group.provider || group.id}</MenuSection>
              {group.models.map((model) => (
                <MenuItem
                  key={model.model}
                  checked={current?.provider === group.id && current.model === model.model}
                  onClick={() => {
                    setOpen(false)
                    void useModelsSource.getState().selectModel(null, group.id, model.model)
                  }}
                >
                  {model.model}
                </MenuItem>
              ))}
            </div>
          ))}
        </Menu>
      )}
    </>
  )
}
