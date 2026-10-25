import { terminalRouter } from '@shared/ipc/terminal'
import type { TerminalDataFact, TerminalExitFact, TerminalPort } from './terminal-port'

/**
 * **终端端口的旧后端那一套**(S4-d 从 `terminal-port.ts` 原样搬来;接缝与挑选在那只文件里)。冻结:只修 bug,新行为
 * 只落在新实现 `next/terminal-next.ts` 上(壳 CLAUDE.md「数据层双轨」三条)。
 *
 * ── 它为什么**不是** `music-port` 的形状 ─────────────────────────────────
 * `music-port` 是 `resources` 那个域的形状(`read / do / onResourceEvent`,
 * 「一个域,零个 scheme 名」)。终端今天**不是**一个资源 scheme —— 把
 * `terminal:` 自述给 AI 是方案表里的 **T3(待拍)**。所以这一层照的是它真正
 * 骑着的那条路:`terminalRouter` 七条(`create / list / write / resize / kill /
 * attach / ack`),一条不多一条不少。等 T3 落地,这只文件换成资源三口、
 * `terminal-source` 那张表跟着换,别处不动 —— 那正是把往返收在一层里的理由。
 *
 * ── 两条推送骑的是**全局事件**,不是这七条 ───────────────────────────────
 * `terminal:data` / `terminal:exit` 是 `@shared/events` 上的两条全局事件
 * (T0,`GLOBAL_EVENT_LEAVES_PROCESS` 里置 true),走 `GET /api/events`。
 * 帧名就是事件的 `type`,载荷原样(`backend/http-server/http-server-global-events.ts`
 * 那条纪律 3)。所以这里用 `client.events.onAny` 按名字挑 —— 与
 * `music-port.onResourceEvent` 逐字同一个理由:`EventHub.on` 的键收窄在
 * `TransportEvents` 那三条上,全局事件不在那张表里。
 *
 * ── 判形:名字与形**都**对上才算 ─────────────────────────────────────────
 * SSE 是一条广播,载荷是从网线上来的。`asDataEvent` / `asExitEvent` 把每一帧
 * 逐字段核一遍(`terminalId` 是串、`seq` 是有限数、`data` 是串),核不过就
 * **当没看见** —— 照 `music-port.asResourceEvent` 那条判例。少了这一层,
 * 一条形状不对的帧会以 `undefined` 的样子写进 xterm。
 */

/** 一帧 `terminal:data` → 这一条认不认。名字与形都对上才算数(SSE 是广播)。 */
export function asDataEvent(data: unknown): TerminalDataFact | null {
  if (!data || typeof data !== 'object') return null
  const row = data as Record<string, unknown>
  if (typeof row.terminalId !== 'string') return null
  if (typeof row.seq !== 'number' || !Number.isFinite(row.seq)) return null
  if (typeof row.data !== 'string') return null
  return { terminalId: row.terminalId, seq: row.seq, data: row.data }
}

/** 一帧 `terminal:exit` → 这一条认不认。`exitCode` 可以是 null(被信号杀掉)。 */
export function asExitEvent(data: unknown): TerminalExitFact | null {
  if (!data || typeof data !== 'object') return null
  const row = data as Record<string, unknown>
  if (typeof row.terminalId !== 'string') return null
  const code = row.exitCode
  if (code !== null && (typeof code !== 'number' || !Number.isFinite(code))) return null
  return { terminalId: row.terminalId, exitCode: code }
}

/** 接上旧后端:它要那个连通之后才存在的客户端,所以是 async;造一次由 `terminal-port.ts` 记住。 */
export async function connectLegacyTerminalPort(): Promise<TerminalPort> {
  const { onethingClient, whenConnected } = await import('../platform/connection')
  const client = await onethingClient()
  const terminal = client.api(terminalRouter)
  /** 一条按帧名挑的订阅。两条推送共用这一句 —— 判形函数由调用方给。 */
  const onFrame = <T>(name: string, parse: (data: unknown) => T | null, cb: (fact: T) => void) =>
    client.events.onAny((frame) => {
      if (frame.name !== name) return
      const fact = parse(frame.data)
      if (fact) cb(fact)
    })
  return {
    ready: () => whenConnected(),
    create: (request) => terminal.create(request),
    list: () => terminal.list({}),
    write: (terminalId, data) => terminal.write({ terminalId, data }),
    resize: (terminalId, cols, rows) => terminal.resize({ terminalId, cols, rows }),
    kill: (terminalId) => terminal.kill({ terminalId }),
    attach: (terminalId) => terminal.attach({ terminalId }),
    ack: (terminalId, bytes, generation) => terminal.ack({ terminalId, bytes, generation }),
    onData: (cb) => onFrame('terminal:data', asDataEvent, cb),
    onExit: (cb) => onFrame('terminal:exit', asExitEvent, cb),
  }
}
