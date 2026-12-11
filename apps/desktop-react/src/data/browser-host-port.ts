import type { ResourceOutcomeView, ResourceReadView } from '@shared/ipc/resources'
import type { NativeViewBridge, NativeViewPush, NativeViewRequest } from '../../electron/native-view-protocol'
import type { BrowserPort, BrowserResourceEvent } from './browser-port'


const REQUEST_TIMEOUT_MS = 10_000
const BROWSER_PREFIX = 'browser:'
const COLLECTION_PATH = '@all'

type ViewRequest =
  | Omit<Extract<NativeViewRequest, { verb: 'view-read' }>, 'requestId'>
  | Omit<Extract<NativeViewRequest, { verb: 'view-run' }>, 'requestId'>

type Pending = {
  resolve(value: unknown): void
  reject(error: Error): void
  timer: ReturnType<typeof setTimeout>
}

function errorView(error: unknown): { name: string; message: string } {
  return error instanceof Error
    ? { name: error.name, message: error.message }
    : { name: 'Error', message: String(error) }
}

function requestIdOf(counter: { value: number }): string {
  const uuid = globalThis.crypto?.randomUUID?.()
  if (uuid) return uuid
  counter.value += 1
  return `view-${counter.value}`
}

function viewIdOf(ref: string): string | null {
  if (!ref.startsWith(BROWSER_PREFIX)) return null
  const path = ref.slice(BROWSER_PREFIX.length)
  return path === '' || path === COLLECTION_PATH ? null : path
}

function refOf(viewId: string): string {
  return viewId ? `${BROWSER_PREFIX}${viewId}` : BROWSER_PREFIX
}

export interface HostBrowserPort extends BrowserPort {
  dispose(): void
}

export function createHostBrowserPort(bridge: NativeViewBridge): HostBrowserPort {
  const pending = new Map<string, Pending>()
  const listeners = new Set<(event: BrowserResourceEvent) => void>()
  const counter = { value: 0 }

  const off = bridge.on((message: NativeViewPush) => {
    if (message.kind === 'view-result') {
      const row = pending.get(message.requestId)
      if (!row) return
      pending.delete(message.requestId)
      clearTimeout(row.timer)
      if (message.result.ok) row.resolve(message.result.value)
      else {
        const error = new Error(message.result.error.message)
        error.name = message.result.error.name
        row.reject(error)
      }
      return
    }
    if (message.kind !== 'view-event') return
    const event: BrowserResourceEvent = {
      ref: refOf(message.viewId),
      event: message.name,
      payload: message.payload,
    }
    for (const listener of [...listeners]) listener(event)
  })

  const request = (message: ViewRequest): Promise<unknown> =>
    new Promise((resolve, reject) => {
      const requestId = requestIdOf(counter)
      const timer = setTimeout(() => {
        pending.delete(requestId)
        reject(new Error('主进程没有回这条视图请求'))
      }, REQUEST_TIMEOUT_MS)
      pending.set(requestId, { resolve, reject, timer })
      bridge.send({ ...message, requestId } as NativeViewRequest)
    })

  return {
    ready: () => Promise.resolve(undefined),
    async read(ref, name, query): Promise<ResourceReadView> {
      try {
        const value = await request({
          verb: 'view-read',
          viewId: viewIdOf(ref),
          name,
          ...(query !== undefined ? { query } : {}),
        })
        return { kind: 'ok', value }
      } catch (error) {
        return { kind: 'failed', error: errorView(error) }
      }
    },
    async do(ref, op, params): Promise<ResourceOutcomeView> {
      try {
        const value = await request({
          verb: 'view-run',
          viewId: viewIdOf(ref),
          op,
          ...(params !== undefined ? { params } : {}),
        })
        return { kind: 'ok', text: typeof value === 'string' ? value : String(value ?? '') }
      } catch (error) {
        return { kind: 'failed', error: errorView(error) }
      }
    },
    onResourceEvent(prefix, callback) {
      const listener = (event: BrowserResourceEvent): void => {
        if (event.ref.startsWith(prefix)) callback(event)
      }
      listeners.add(listener)
      return () => { listeners.delete(listener) }
    },
    nativeView: bridge,
    dispose() {
      off()
      for (const row of pending.values()) {
        clearTimeout(row.timer)
        row.reject(new Error('浏览器的本地视图口已经拆掉'))
      }
      pending.clear()
      listeners.clear()
    },
  }
}
