import type { ResourceOutcomeView, ResourceReadView } from '@shared/ipc/resources'
import type { NativeViewBridge, NativeViewPush, NativeViewRequest } from '../../electron/native-view-protocol'
import type { BrowserPort, BrowserResourceEvent } from './browser-port'

/**
 * 人用的内置浏览器在新后端下的数据口 —— 主进程那半边经 `host:native-view` 的
 * `view-read` / `view-run` 答。
 *
 * 旧后端下浏览器走 `resources` 域(`browser:` 由主进程以「一扇壳」的身份交给
 * core),于是壳这一侧与 AI 同一条路。新后端没有那套壳侧资源登记,人自己按的
 * 那些钮不该再绕后端一圈:tab 表、开一格、去一个地址本来就只有主进程答得出。
 * AI 那一侧不在这条口上,它要按 U48 ⑤ 单独设计。
 *
 * 这条口只在一件事上替代旧 RPC:**传输形状**照旧是 `BrowserPort` 的三口
 * (read / do / onResourceEvent),所以 `browser-source.ts` 那张表与七只 mutation
 * 一个字都不用改。回执按 `requestId` 对号,事实按 `view-event` 到。
 */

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

/** `browser:<tabId>` → tabId;命名空间级的保留坐标 → `null`。 */
function viewIdOf(ref: string): string | null {
  if (!ref.startsWith(BROWSER_PREFIX)) return null
  const path = ref.slice(BROWSER_PREFIX.length)
  return path === '' || path === COLLECTION_PATH ? null : path
}

function refOf(viewId: string): string {
  return viewId ? `${BROWSER_PREFIX}${viewId}` : BROWSER_PREFIX
}

export interface HostBrowserPort extends BrowserPort {
  /** 退订主进程推过来的那一支(测试与 HMR 用)。 */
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
