import { useMemo, useRef, useState } from 'react'
import { resolveIcon, MessagesSquare } from '../../components/icons'
import { SESSION_OPEN_MODE_LABELS, SESSION_OPEN_MODES, useSessionOpenMode } from '../../data/session-open-mode'
import { useT } from '../../i18n'
import { useBackendHas } from '../../platform/backend-capabilities'
import { openPlacementOf, setItemPlacement } from '../../stage/entries'
import { APPS_ITEM_ID, fixedPlacementOf, STAGE_ITEMS } from '../../stage/items'
import { useStageStore } from '../../stage/store'
import { OPEN_PLACEMENT_CHOICES, placementKey, type StageItemSpec } from '../../stage/types'
import { ButtonBase } from '../../ui/ButtonBase'
import { Menu, MenuItem } from '../../ui/Menu'
import { Row, RowGroup } from '../../ui/RowGroup'
import { Segmented } from '../../ui/Segmented'
import { SettingsBlock, SettingsPage } from './SettingsPage'
import s from './OpenPage.module.css'

const ROOM = ['edge:left', 'center', 'edge:right', 'edge:bottom']
const OUTSIDE = ['float', 'stage', 'full']

type Choice = (typeof OPEN_PLACEMENT_CHOICES)[number]
const choicesOf = (keys: readonly string[]) => keys.flatMap((key) => OPEN_PLACEMENT_CHOICES.filter((one) => one.key === key))

export function OpenPage() {
  const t = useT()
  const mode = useSessionOpenMode((st) => st.mode)
  const setMode = useSessionOpenMode((st) => st.setMode)
  return (
    <SettingsPage titleKey="settings.pageLayout">
      <SettingsBlock title={t('settings.placeSection')} help={t('settings.placeHelp')}>
        <PlacementPlan />
      </SettingsBlock>
      <SettingsBlock title={t('settings.sectionSessions')}>
        <RowGroup>
          <Row icon={MessagesSquare} label={t('sessions.openMode')} help={t('sessions.openModeHint')} wrap>
            <Segmented
              options={SESSION_OPEN_MODES.map((value) => ({ value, label: t(SESSION_OPEN_MODE_LABELS[value]) }))}
              value={mode}
              onChange={setMode}
              label={t('sessions.openMode')}
            />
          </Row>
        </RowGroup>
      </SettingsBlock>
    </SettingsPage>
  )
}

function PlacementPlan() {
  const has = useBackendHas()
  const memory = useStageStore((st) => st.memory)
  const [dragging, setDragging] = useState<string | null>(null)
  const items = useMemo(() => STAGE_ITEMS.filter((item) => item.id !== APPS_ITEM_ID && !fixedPlacementOf(item.id) && has(item.requires, item.nextOnly)), [has])

  const within = (key: string) => items.filter((item) => placementKey(openPlacementOf(memory, item.id)) === key)
  const elsewhere = choicesOf(OUTSIDE).filter((choice) => within(choice.key).length > 0)
  const zone = (choice: Choice) => (
    <Zone
      key={choice.key}
      choice={choice}
      items={within(choice.key)}
      dragging={dragging}
      onDragging={setDragging}
    />
  )
  return (
    <RowGroup className={s.plan} data-testid="open-plan">
      <div className={s.room}>{choicesOf(ROOM).map(zone)}</div>
      {elsewhere.length > 0 && <div className={s.outside}>{elsewhere.map(zone)}</div>}
    </RowGroup>
  )
}

function Zone({
  choice,
  items,
  dragging,
  onDragging,
}: {
  choice: Choice
  items: readonly StageItemSpec[]
  dragging: string | null
  onDragging: (id: string | null) => void
}) {
  const t = useT()
  const [over, setOver] = useState(false)
  return (
    <div
      className={s.zone}
      role="group"
      aria-label={t(choice.labelKey)}
      data-zone={choice.key}
      data-over={over && dragging ? '' : undefined}
      onDragOver={(event) => {
        if (!dragging) return
        event.preventDefault()
        setOver(true)
      }}
      onDragLeave={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setOver(false)
      }}
      onDrop={(event) => {
        event.preventDefault()
        setOver(false)
        if (dragging) setItemPlacement(dragging, choice.placement)
        onDragging(null)
      }}
    >
      <div className={s.zoneName}>{t(choice.labelKey)}</div>
      {items.map((item) => (
        <PanelChip key={item.id} item={item} current={choice} dragging={dragging === item.id} onDragging={onDragging} />
      ))}
    </div>
  )
}

function PanelChip({
  item,
  current,
  dragging,
  onDragging,
}: {
  item: StageItemSpec
  current: Choice
  dragging: boolean
  onDragging: (id: string | null) => void
}) {
  const t = useT()
  const ref = useRef<HTMLButtonElement>(null)
  const [open, setOpen] = useState(false)
  const Icon = resolveIcon(item.icon)
  const name = t(item.titleKey)
  const rect = () => ref.current?.getBoundingClientRect() ?? null
  return (
    <>
      <ButtonBase
        ref={ref}
        className={s.panel}
        draggable
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={t('settings.placeNow', { name, place: t(current.labelKey) })}
        data-testid={`open-place-${item.id}`}
        data-place={current.key}
        data-dragging={dragging ? '' : undefined}
        onClick={() => setOpen(true)}
        onDragStart={(event) => {
          event.dataTransfer.effectAllowed = 'move'
          event.dataTransfer.setData('text/plain', name)
          onDragging(item.id)
        }}
        onDragEnd={() => onDragging(null)}
      >
        <Icon className={s.panelIcon} strokeWidth={1.75} aria-hidden="true" />
        <span className={s.panelName}>{name}</span>
      </ButtonBase>
      {open ? (
        <Menu
          x={rect()?.left ?? 0}
          y={rect()?.bottom ?? 0}
          anchor={rect}
          owner={ref}
          label={t('place.titleOf', { name })}
          onClose={() => setOpen(false)}
        >
          {OPEN_PLACEMENT_CHOICES.map((choice) => (
            <MenuItem
              key={choice.key}
              icon={resolveIcon(choice.icon)}
              checked={choice.key === current.key}
              testId={`open-place-choice-${choice.key}`}
              onClick={() => {
                setOpen(false)
                setItemPlacement(item.id, choice.placement)
              }}
            >
              {t(choice.labelKey)}
            </MenuItem>
          ))}
        </Menu>
      ) : null}
    </>
  )
}
