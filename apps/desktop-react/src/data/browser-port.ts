import { resourcesRouter } from '@shared/ipc/resources'
import { createHostBrowserPort, type HostBrowserPort } from './browser-host-port'
import type { ResourceOutcomeView, ResourceReadView } from '@shared/ipc/resources'
import type {
  AppMenuItemSpec,
  AppMenuSection,
  AppMenuSpec,
  NativeViewBounds,
  NativeViewBridge,
  NativeViewPush,
  NativeViewRequest,
} from '../../electron/native-view-protocol'


export interface BrowserResourceEvent {
  ref: string
  event: string
  payload: unknown
}

export interface BrowserPort {
  ready(): Promise<unknown>
  read(ref: string, name: string, query?: Record<string, unknown>): Promise<ResourceReadView>
  do(ref: string, op: string, params?: Record<string, unknown>): Promise<ResourceOutcomeView>
  onResourceEvent(prefix: string, callback: (event: BrowserResourceEvent) => void): () => void
  nativeView: NativeViewBridge | undefined
}

let port: BrowserPort | undefined

export function configureBrowserPort(next: BrowserPort | undefined): void {
  port = next
  if (next === undefined) pending = undefined
}

function asResourceEvent(data: unknown): BrowserResourceEvent | null {
  if (!data || typeof data !== 'object') return null
  const row = data as Record<string, unknown>
  if (typeof row.ref !== 'string' || typeof row.event !== 'string') return null
  return { ref: row.ref, event: row.event, payload: row.payload }
}

function hostNativeView(): NativeViewBridge | undefined {
  const host = (globalThis as unknown as { window?: { onethingHost?: { nativeView?: NativeViewBridge } } })
    .window?.onethingHost
  return host?.nativeView
}

async function legacyPort(): Promise<BrowserPort> {
  const { onethingClient, whenConnected } = await import('../platform/connection')
  const client = await onethingClient()
  const resources = client.api(resourcesRouter)
  return {
    ready: () => whenConnected(),
    read: (ref, name, query) => resources.read({ ref, name, ...(query ? { query } : {}) }),
    do: (ref, op, params) => resources.do({ ref, op, ...(params ? { params } : {}) }),
    onResourceEvent: (prefix, callback) =>
      client.events.onAny((frame) => {
        if (frame.name !== 'resource:event') return
        const fact = asResourceEvent(frame.data)
        if (!fact || !fact.ref.startsWith(prefix)) return
        callback(fact)
      }),
    nativeView: hostNativeView(),
  }
}

let pending: Promise<BrowserPort> | undefined
let hostPort: HostBrowserPort | undefined

async function realPort(): Promise<BrowserPort> {
  try {
    return await legacyPort()
  } catch (error) {
    const bridge = hostNativeView()
    if (!bridge || bridge.viewData !== true) throw error
    const { isLegacyClientRefusedOnNext } = await import('../platform/connection')
    if (!isLegacyClientRefusedOnNext(error)) throw error
    hostPort = createHostBrowserPort(bridge)
    return hostPort
  }
}

export function browserPort(): Promise<BrowserPort> {
  if (port) return Promise.resolve(port)
  pending ??= realPort()
  return pending
}

export function nativeViewBridge(): NativeViewBridge | undefined {
  return port ? port.nativeView : hostNativeView()
}

export type { NativeViewBounds, NativeViewBridge, NativeViewPush, NativeViewRequest }
export type { NativePopupItem, NativePopupSpec } from '../../electron/native-view-protocol'
export type { AppMenuItemSpec, AppMenuSection, AppMenuSpec }

if (import.meta.hot) {
  import.meta.hot.dispose(() => {
    hostPort?.dispose()
    hostPort = undefined
    pending = undefined
  })
}
