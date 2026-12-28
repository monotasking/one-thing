import { useRef, type MouseEvent, type ReactNode } from 'react'
import { useRoving } from '../../ui/a11y/roving'
import { ButtonBase } from '../../ui/ButtonBase'
import { HelpTip } from '../../ui/HelpTip'
import { StatusDot, type StatusDotTone } from '../../ui/StatusDot'
import { Tooltip } from '../../ui/Tooltip'
import { useSettingsNav } from './store'
import s from './SettingsLayout.module.css'

export type RosterTone = 'warn' | 'danger'

const DOT_OF: Readonly<Record<RosterTone, StatusDotTone>> = { warn: 'warn', danger: 'bad' }

export interface RosterItem {
  readonly id: string
  readonly name: string
  readonly lead?: ReactNode
  readonly status?: ReactNode
  readonly tone?: RosterTone
  readonly toneLabel?: string
  readonly off?: boolean
  readonly data?: Readonly<Record<`data-${string}`, string>>
}

export interface RosterSection {
  readonly id: string
  readonly label?: string
  readonly items: readonly RosterItem[]
}

export function Roster({
  title,
  action,
  sections,
  selectedId,
  onSelect,
  onItemMenu,
  children,
  empty,
  testId,
}: {
  title: string
  action?: ReactNode
  sections: readonly RosterSection[]
  selectedId: string | null
  onSelect: (id: string) => void
  onItemMenu?: (id: string, x: number, y: number) => void
  children: ReactNode
  empty?: ReactNode
  testId?: string
}) {
  const rowsRef = useRef<HTMLDivElement>(null)
  const setView = useSettingsNav((st) => st.setView)
  useRoving(rowsRef, { axis: 'vertical' })
  return (
    <div className={s.roster} data-testid={testId}>
      <div className={s.rosterList}>
        <div className={s.rosterHead}>
          <h2 className={s.rosterTitle}>{title}</h2>
          {action}
        </div>
        <div ref={rowsRef} className={s.rosterRows}>
          {sections.map((section) => (
            <div key={section.id} className={s.rosterSection}>
              {section.label ? <h3 className={s.rosterGroup}>{section.label}</h3> : null}
              {section.items.map((item) => (
                <RosterRow
                  key={item.id}
                  item={item}
                  current={item.id === selectedId}
                  onPick={() => {
                    onSelect(item.id)
                    setView('detail')
                  }}
                  {...(onItemMenu
                    ? {
                        onContextMenu: (event: MouseEvent) => {
                          event.preventDefault()
                          onItemMenu(item.id, event.clientX, event.clientY)
                        },
                      }
                    : {})}
                />
              ))}
            </div>
          ))}
          {empty}
        </div>
      </div>
      <div key={selectedId} className={s.detail}>
        <div className={s.detailBody}>{children}</div>
      </div>
    </div>
  )
}

function RosterRow({
  item,
  current,
  onPick,
  onContextMenu,
}: {
  item: RosterItem
  current: boolean
  onPick: () => void
  onContextMenu?: (event: MouseEvent) => void
}) {
  return (
    <ButtonBase
      {...item.data}
      className={s.item}
      aria-current={current ? 'true' : undefined}
      data-roving-item=""
      data-roster-item={item.id}
      data-off={item.off ? '' : undefined}
      onClick={onPick}
      onContextMenu={onContextMenu}
    >
      {item.lead ? <span className={s.itemLead}>{item.lead}</span> : null}
      <Tooltip content={item.name}>
        <span className={s.itemName}>{item.name}</span>
      </Tooltip>
      {item.status ? (
        <span className={s.itemStatus}>
          {item.tone ? <StatusDot className={s.itemDot} tone={DOT_OF[item.tone]} /> : null}
          {item.status}
        </span>
      ) : item.tone && item.toneLabel ? (
        <Tooltip content={item.toneLabel}>
          <span className={s.itemMark}><StatusDot tone={DOT_OF[item.tone]} label={item.toneLabel} /></span>
        </Tooltip>
      ) : null}
    </ButtonBase>
  )
}

export function RosterInitial({ name, size }: { name: string; size?: 'lg' }) {
  return (
    <span className={s.initial} data-size={size} aria-hidden="true">
      {[...name.trim()][0]?.toUpperCase() ?? ''}
    </span>
  )
}

export function DetailHead({ lead, title, help, children, testId }: { lead?: ReactNode; title: string; help?: string; children?: ReactNode; testId?: string }) {
  return (
    <div className={s.detailHead} data-testid={testId}>
      {lead}
      <div className={s.detailTitleBox}>
        <Tooltip content={title}>
          <h2 className={s.detailTitle}>{title}</h2>
        </Tooltip>
        {help ? <HelpTip content={help} /> : null}
      </div>
      {children}
    </div>
  )
}
