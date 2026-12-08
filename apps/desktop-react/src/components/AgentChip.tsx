import { useLayoutEffect, useRef, useState } from 'react'
import type { CSSProperties } from 'react'
import { DEFAULT_AGENT_ID } from '@shared/ipc/agents'
import { ChevronDown } from './icons'
import { gradientIndexOf } from './gradient'
import { Menu, MenuItem, MenuSeparator } from '../ui/Menu'
import { ButtonBase } from '../ui/ButtonBase'
import { useAgentMenu } from './agent-menu'
import {
  agentMutation,
  findAgentOption,
  resolveAgentId,
  rosterOf,
  switchKey,
  useAgentRoster,
  useAgentsSource,
  type AgentOption,
} from '../data/agents-source'
import { useAsyncPending } from '../data/kernel'
import { useSessionsSource } from '../data/sessions-source'
import { findSession } from '../expose/projection'
import { useExposeStore } from '../expose/store'
import { useT } from '../i18n'
import s from './AgentChip.module.css'


function initialOf(name: string): string {
  return [...name][0] ?? ''
}

export { gradientIndexOf } from './gradient'

interface AvatarProps {
  agent: AgentOption | undefined
  fallbackName: string
  size: 'chip' | 'row'
}

function AgentAvatar({ agent, fallbackName, size }: AvatarProps) {
  const id = agent?.id ?? DEFAULT_AGENT_ID
  const name = agent?.name || fallbackName
  const custom = agent?.color ?? null
  const cls = [
    s.avatar,
    size === 'row' ? s.avatarRow : s.avatarChip,
    custom ? s.avatarCustom : s[`grad${gradientIndexOf(id)}`],
  ]
    .filter(Boolean)
    .join(' ')
  const style = custom ? ({ ['--agent-color']: custom } as CSSProperties) : undefined
  return (
    <span className={cls} style={style} aria-hidden="true">
      {agent?.avatar ?? initialOf(name)}
    </span>
  )
}

interface RowProps {
  agent: AgentOption | undefined
  name: string
  description: string | null
  fallbackName: string
}

function AgentRow({ agent, name, description, fallbackName }: RowProps) {
  return (
    <span className={s.row}>
      <AgentAvatar agent={agent} fallbackName={fallbackName} size="row" />
      <span className={s.rowText}>
        <span className={s.rowName}>{name}</span>
        {description && <span className={s.rowDesc}>{description}</span>}
      </span>
    </span>
  )
}

export function AgentChip() {
  const t = useT()
  const ref = useRef<HTMLButtonElement>(null)

  const open = useAgentMenu((st) => st.open)
  const setOpen = useAgentMenu((st) => st.setOpen)
  const toggle = useAgentMenu((st) => st.toggle)

  const { agents, inflight: rosterInflight } = useAgentRoster()
  const optimistic = useAgentsSource((st) => st.optimistic)
  const pendingAgentId = useAgentsSource((st) => st.pendingAgentId)
  const switchAgent = useAgentsSource((st) => st.switchAgent)

  const currentSessionId = useExposeStore((st) => st.currentSessionId)
  const sessions = useSessionsSource((st) => st.sessions)
  const session = findSession(sessions, currentSessionId)

  const switching = useAsyncPending(agentMutation, switchKey(session?.id ?? ''))

  const activeId = session
    ? resolveAgentId(optimistic, session.id, session.agentId)
    : (pendingAgentId ?? DEFAULT_AGENT_ID)
  const active = findAgentOption(agents, activeId)
  const defaultName = t('agent.default')
  const defaultAgent = findAgentOption(agents, DEFAULT_AGENT_ID)
  const defaultRowName = defaultName
  const activeName =
    activeId === DEFAULT_AGENT_ID ? defaultName : (active?.name || defaultName)
  const roster = rosterOf(agents).filter((a) => a.id !== DEFAULT_AGENT_ID)
  const rosterMissing = roster.length === 0

  const [anchor, setAnchor] = useState<{ x: number; y: number } | null>(null)

  useLayoutEffect(() => {
    if (!open) {
      setAnchor(null)
      return
    }
    const r = ref.current?.getBoundingClientRect()
    setAnchor(r ? { x: r.left, y: r.bottom } : null)
  }, [open])

  const pick = (agentId: string) => {
    setOpen(false)
    if (switching) return
    void switchAgent(session?.id ?? null, agentId)
  }

  return (
    <>
      <ButtonBase
        ref={ref}
        className={s.chip}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-busy={switching}
        aria-label={t('agent.menuLabel')}
        onPointerDown={(e) => e.stopPropagation()}
        onClick={toggle}
      >
        <AgentAvatar agent={active} fallbackName={activeName} size="chip" />
        <span className={s.name}>{activeName}</span>
        <ChevronDown className={s.chevron} strokeWidth={1.75} aria-hidden="true" />
      </ButtonBase>

      {anchor && (
        <Menu x={anchor.x} y={anchor.y} onClose={() => setOpen(false)} label={t('agent.menuLabel')}>
          <div className={s.menu}>
            <MenuItem
              checked={activeId === DEFAULT_AGENT_ID}
              onClick={() => pick(DEFAULT_AGENT_ID)}
            >
              <AgentRow
                agent={defaultAgent}
                name={defaultRowName}
                description={defaultAgent?.description ?? null}
                fallbackName={defaultName}
              />
            </MenuItem>

            {roster.map((agent) => (
              <MenuItem key={agent.id} checked={activeId === agent.id} onClick={() => pick(agent.id)}>
                <AgentRow
                  agent={agent}
                  name={agent.name}
                  description={agent.description}
                  fallbackName={defaultName}
                />
              </MenuItem>
            ))}

            {rosterMissing && !rosterInflight && (
              <div className={s.unavailable}>{t('agent.rosterUnavailable')}</div>
            )}

            <MenuSeparator />

            <ButtonBase className={s.manage} role="menuitem" disabled>
              {t('agent.manage')}
            </ButtonBase>
          </div>
        </Menu>
      )}
    </>
  )
}
