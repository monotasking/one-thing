import { useEffect } from 'react'
import { useStore } from 'zustand'
import { createStore } from 'zustand/vanilla'
import { Check } from '../../components/icons'
import { sessionSidebar, type SessionSidebarState, type SidebarThreadRow } from '../../data/sessions-sidebar'
import type { MessageKey, TFn } from '../../i18n'
import { StatusDot } from '../../ui/StatusDot'
import { threadMarkOf } from '../project-board-model'
import s from './ProjectView.module.css'

/** 新会话列表不在场时的一份空表(hook 的次序要稳:没有数据层也照样订一份)。 */
const EMPTY_STORE = createStore<SessionSidebarState>(() => ({
  phase: 'initial',
  complete: false,
  error: null,
  cards: new Map(),
  dirs: null,
  threads: new Map(),
}))

export function useSidebar<T>(selector: (state: SessionSidebarState) => T): T {
  return useStore(sessionSidebar()?.store ?? EMPTY_STORE, selector)
}

/** 数据层没起就叫它起(会话总览从没打开过时,看板与工具卡照样要有数据)。 */
export function useSidebarStarted(): void {
  useEffect(() => sessionSidebar()?.start(), [])
}

const STATUS_WORD: Readonly<Record<SidebarThreadRow['status'], MessageKey>> = {
  'waiting-approval': 'projectView.state.waiting',
  blocked: 'projectView.state.blocked',
  failed: 'projectView.state.failed',
  running: 'projectView.state.running',
  idle: 'projectView.state.idle',
  completed: 'projectView.state.completed',
}

export function statusWord(status: SidebarThreadRow['status'], t: TFn): string {
  return t(STATUS_WORD[status])
}

export function ThreadMark({ status, t, className }: { status: SidebarThreadRow['status']; t: TFn; className?: string }) {
  const mark = threadMarkOf(status)
  const label = statusWord(status, t)
  const cls = className ? `${s.mark} ${className}` : s.mark
  if (mark.kind === 'check') {
    return (
      <span className={cls} data-mark="check" role="img" aria-label={label}>
        <Check className={s.check} strokeWidth={2} aria-hidden="true" />
      </span>
    )
  }
  return (
    <span className={cls} data-mark={mark.tone}>
      <StatusDot tone={mark.tone} label={label} />
    </span>
  )
}

/** 还没起标题的线程那一格占位(不编一个名字)。 */
export const untitledThread = (t: TFn) => t('sessionSidebar.untitledCoding')
