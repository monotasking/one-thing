import { create } from 'zustand'
import type { BackendHostState } from '@shared/contracts/client-action'
import { formatUptime } from '../format/quantity'
import { t } from '../i18n'
import { notify, retractNotify } from '../services/notify'
import { backendHostPort } from './backend-host-port'
import { createMutation, createQuery } from './kernel'


interface BackendHostStore {
  state: BackendHostState | null
}

export const useBackendHost = create<BackendHostStore>(() => ({ state: null }))

export function useBackendHostState(): BackendHostState | null {
  return useBackendHost((store) => store.state)
}

export const BACKEND_UPTIME_TICK_MS = 30_000

export function backendStatusLine(state: BackendHostState | null, now: number = Date.now()): string | null {
  if (!state) return null
  switch (state.phase) {
    case 'running': {
      if (state.port === undefined) return t('backend.statusStarting')
      if (!state.startedAt) return t('backend.statusRunningNoUptime', { port: state.port })
      return t('backend.statusRunning', { port: state.port, duration: formatUptime(now - state.startedAt) })
    }
    case 'starting':
      return t('backend.statusStarting')
    case 'restarting':
      return t('backend.reconnecting')
    case 'stopped':
      return t('backend.stoppedBanner')
    default:
      return null
  }
}

export function canRestartBackend(state: BackendHostState | null): boolean {
  if (!state || state.ownedByDesktop === false) return false
  return state.phase === 'running' || state.phase === 'stopped' || state.phase === 'idle'
}

export const restartBackendMutation = createMutation<void, void>('backendHost.restart', {
  run: async () => {
    const done = await (await backendHostPort()).restart()
    if (!done.ok) throw new Error(done.error || t('backend.restartFailed'))
  },
})


export const backendKeepRunningQuery = createQuery('backendHost.keepRunning', async () => {
  const response = await (await backendHostPort()).readSettings()
  if (!response.success || !response.settings) throw new Error(response.error || t('backend.keepRunningLoadFailed'))
  return response.settings.general?.backendKeepRunningAfterQuit === true
})

export const saveKeepRunningMutation = createMutation<boolean, boolean>('backendHost.keepRunning.save', {
  run: async (on) => {
    const p = await backendHostPort()
    const current = await p.readSettings()
    if (!current.success || !current.settings) throw new Error(current.error || t('backend.keepRunningLoadFailed'))
    const response = await p.saveSettings({
      ...current.settings,
      general: { ...current.settings.general, backendKeepRunningAfterQuit: on },
    })
    if (!response.success) throw new Error(response.error || t('backend.keepRunningSaveFailed'))
    return response.settings?.general?.backendKeepRunningAfterQuit === true
  },
  optimistic: (on) => backendKeepRunningQuery.patch(on),
  settle: (saved) => { backendKeepRunningQuery.patch(saved) },
})


const toasts: { reconnecting: string | null; stopped: string | null } = { reconnecting: null, stopped: null }

function retract(which: keyof typeof toasts): void {
  const id = toasts[which]
  if (id) retractNotify(id)
  toasts[which] = null
}

export function backendStoppedNotice(state: BackendHostState): { title: string; body?: string } {
  const mismatch = state.incompatible
  if (!mismatch) return { title: t('backend.stoppedBanner'), ...(state.error ? { body: state.error } : {}) }
  const newer = mismatch.found !== null && mismatch.found > mismatch.expected
  const pid = state.pid !== undefined ? String(state.pid) : '?'
  return { title: t('backend.incompatibleTitle'), body: t(newer ? 'backend.incompatibleNewer' : 'backend.incompatibleOlder', { pid }) }
}

function showStopped(state: BackendHostState): void {
  if (toasts.stopped) return
  toasts.stopped = notify(
    {
      level: 'error',
      ...backendStoppedNotice(state),
      source: 'backend-host',
    },
    {
      action: { label: t('backend.restartShort'), onClick: () => void restartBackendMutation.run() },
      secondaryAction: {
        label: t('backend.viewLog'),
        onClick: () => { void backendHostPort().then((p) => p.revealLog()).catch(() => undefined) },
      },
    },
  )
}

export function receiveBackendHostState(state: BackendHostState): void {
  useBackendHost.setState({ state })
  if (state.phase === 'restarting') {
    retract('stopped')
    if (!toasts.reconnecting) {
      toasts.reconnecting = notify({ level: 'warn', title: t('backend.reconnecting'), source: 'backend-host' })
    }
    return
  }
  retract('reconnecting')
  if (state.phase === 'stopped') showStopped(state)
  else retract('stopped')
}

let unsubscribe: (() => void) | undefined
let starting: Promise<void> | undefined

export function startBackendHost(): Promise<void> {
  if (unsubscribe || starting) return starting ?? Promise.resolve()
  starting = (async () => {
    try {
      const p = await backendHostPort()
      if (!p.available()) return
      unsubscribe = p.onState(receiveBackendHostState)
      const state = await p.readState()
      if (state && !useBackendHost.getState().state) receiveBackendHostState(state)
    } catch {
    } finally {
      starting = undefined
    }
  })()
  return starting
}

export function stopBackendHost(): void {
  unsubscribe?.()
  unsubscribe = undefined
  starting = undefined
  retract('reconnecting')
  retract('stopped')
  useBackendHost.setState({ state: null })
  restartBackendMutation.reset()
  saveKeepRunningMutation.reset()
  backendKeepRunningQuery.reset()
}

if (import.meta.hot) {
  import.meta.hot.dispose(stopBackendHost)
}
