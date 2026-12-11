import { Section } from './Section'
import { Segmented } from '../../ui/Segmented'
import { Switch } from '../../ui/Switch'
import { useStageStore } from '../../stage/store'
import { useT } from '../../i18n'
import type { MessageKey } from '../../i18n'
import type {
  DockAlign,
  DockDisplay,
  DockEdge,
  DockMagnifyLevel,
  DockSize,
  ShelfRail,
  TabFace,
} from '../../stage/types'
import s from './Settings.module.css'

const DOCK_OPTIONS: Array<{ value: DockDisplay; labelKey: MessageKey }> = [
  { value: 'always', labelKey: 'settings.dockAlways' },
  { value: 'autohide', labelKey: 'settings.dockAutohide' },
]

const SHELF_RAIL_OPTIONS: Array<{ value: ShelfRail; labelKey: MessageKey }> = [
  { value: 'shown', labelKey: 'settings.shelfRailShown' },
  { value: 'hidden', labelKey: 'settings.shelfRailHidden' },
]

const TAB_FACE_OPTIONS: Array<{ value: TabFace; labelKey: MessageKey }> = [
  { value: 'icon', labelKey: 'settings.tabFaceIcon' },
  { value: 'text', labelKey: 'settings.tabFaceText' },
]

const EDGE_OPTIONS: Array<{ value: DockEdge; labelKey: MessageKey }> = [
  { value: 'bottom', labelKey: 'dock.edgeBottom' },
  { value: 'top', labelKey: 'dock.edgeTop' },
  { value: 'left', labelKey: 'dock.edgeLeft' },
  { value: 'right', labelKey: 'dock.edgeRight' },
]

const ALIGN_OPTIONS: Array<{ value: DockAlign; labelKey: MessageKey }> = [
  { value: 'start', labelKey: 'dock.alignStart' },
  { value: 'center', labelKey: 'dock.alignCenter' },
  { value: 'end', labelKey: 'dock.alignEnd' },
]

const SIZE_OPTIONS: Array<{ value: DockSize; labelKey: MessageKey }> = [
  { value: 'sm', labelKey: 'dock.sizeSm' },
  { value: 'md', labelKey: 'dock.sizeMd' },
  { value: 'lg', labelKey: 'dock.sizeLg' },
]

const MAGNIFY_OPTIONS: Array<{ value: DockMagnifyLevel; labelKey: MessageKey }> = [
  { value: 'sm', labelKey: 'dock.magnifySm' },
  { value: 'md', labelKey: 'dock.magnifyMd' },
  { value: 'lg', labelKey: 'dock.magnifyLg' },
]

export function DockPage() {
  const t = useT()
  const dockDisplay = useStageStore((st) => st.dockDisplay)
  const setDockDisplay = useStageStore((st) => st.setDockDisplay)
  const shelfRail = useStageStore((st) => st.shelfRail)
  const setShelfRail = useStageStore((st) => st.setShelfRail)
  const shelfTabFace = useStageStore((st) => st.shelfTabFace)
  const setShelfTabFace = useStageStore((st) => st.setShelfTabFace)
  const paneTabFace = useStageStore((st) => st.paneTabFace)
  const setPaneTabFace = useStageStore((st) => st.setPaneTabFace)
  const dockEdge = useStageStore((st) => st.dockEdge)
  const setDockEdge = useStageStore((st) => st.setDockEdge)
  const dockAlign = useStageStore((st) => st.dockAlign)
  const setDockAlign = useStageStore((st) => st.setDockAlign)
  const dockSize = useStageStore((st) => st.dockSize)
  const setDockSize = useStageStore((st) => st.setDockSize)
  const dockMagnify = useStageStore((st) => st.dockMagnify)
  const setDockMagnify = useStageStore((st) => st.setDockMagnify)
  const dockMagnifyLevel = useStageStore((st) => st.dockMagnifyLevel)
  const setDockMagnifyLevel = useStageStore((st) => st.setDockMagnifyLevel)
  const dockRunningDot = useStageStore((st) => st.dockRunningDot)
  const setDockRunningDot = useStageStore((st) => st.setDockRunningDot)

  const opts = <T extends string>(table: Array<{ value: T; labelKey: MessageKey }>) =>
    table.map((o) => ({ value: o.value, label: t(o.labelKey) }))

  return (
    <Section titleKey="settings.sectionDock">
      <div className={s.settingRow}>
        <div>
          <div className={s.settingRowLabel}>{t('settings.dockDisplay')}</div>
          <div className={s.settingRowHint}>{t('settings.dockDisplayHint')}</div>
        </div>
        <Segmented
          options={opts(DOCK_OPTIONS)}
          value={dockDisplay}
          onChange={setDockDisplay}
          label={t('settings.dockDisplay')}
        />
      </div>

      <div className={s.settingRow}>
        <div>
          <div className={s.settingRowLabel}>{t('settings.shelfRail')}</div>
          <div className={s.settingRowHint}>{t('settings.shelfRailHint')}</div>
        </div>
        <Segmented
          options={opts(SHELF_RAIL_OPTIONS)}
          value={shelfRail}
          onChange={setShelfRail}
          label={t('settings.shelfRail')}
        />
      </div>

      <div className={s.settingRow}>
        <div>
          <div className={s.settingRowLabel}>{t('settings.tabFaceShelf')}</div>
          <div className={s.settingRowHint}>{t('settings.tabFaceShelfHint')}</div>
        </div>
        <Segmented
          options={opts(TAB_FACE_OPTIONS)}
          value={shelfTabFace}
          onChange={setShelfTabFace}
          label={t('settings.tabFaceShelf')}
        />
      </div>

      <div className={s.settingRow}>
        <div>
          <div className={s.settingRowLabel}>{t('settings.tabFacePane')}</div>
          <div className={s.settingRowHint}>{t('settings.tabFacePaneHint')}</div>
        </div>
        <Segmented
          options={opts(TAB_FACE_OPTIONS)}
          value={paneTabFace}
          onChange={setPaneTabFace}
          label={t('settings.tabFacePane')}
        />
      </div>

      <div className={s.settingRow}>
        <div className={s.settingRowLabel}>{t('dock.edge')}</div>
        <Segmented
          options={opts(EDGE_OPTIONS)}
          value={dockEdge}
          onChange={setDockEdge}
          label={t('dock.edge')}
          data-testid="dock-settings-edge"
        />
      </div>

      <div className={s.settingRow}>
        <div className={s.settingRowLabel}>{t('dock.align')}</div>
        <Segmented
          options={opts(ALIGN_OPTIONS)}
          value={dockAlign}
          onChange={setDockAlign}
          label={t('dock.align')}
        />
      </div>

      <div className={s.settingRow}>
        <div className={s.settingRowLabel}>{t('dock.size')}</div>
        <Segmented
          options={opts(SIZE_OPTIONS)}
          value={dockSize}
          onChange={setDockSize}
          label={t('dock.size')}
          data-testid="dock-settings-size"
        />
      </div>

      
      <div className={s.settingRow}>
        <div>
          <div className={s.settingRowLabel}>{t('dock.magnify')}</div>
          <div className={s.settingRowHint}>{t('dock.magnifyHint')}</div>
        </div>
        <Switch checked={dockMagnify} onChange={setDockMagnify} label={t('dock.magnify')} />
      </div>

      <div className={s.settingRow}>
        <div className={s.settingRowLabel}>{t('dock.magnifyLevel')}</div>
        <Segmented
          options={opts(MAGNIFY_OPTIONS)}
          value={dockMagnifyLevel}
          onChange={setDockMagnifyLevel}
          data-testid="dock-settings-magnify-level"
          label={t('dock.magnifyLevel')}
          disabled={!dockMagnify}
        />
      </div>

      <div className={s.settingRow}>
        <div>
          <div className={s.settingRowLabel}>{t('dock.runningDot')}</div>
          <div className={s.settingRowHint}>{t('dock.runningDotHint')}</div>
        </div>
        <Switch
          checked={dockRunningDot}
          onChange={setDockRunningDot}
          label={t('dock.runningDot')}
        />
      </div>
    </Section>
  )
}
