import type {
  TerminalAttachResponse,
  TerminalCreateRequest,
  TerminalCreateResponse,
  TerminalDataEvent,
  TerminalExitEvent,
  TerminalListResponse,
  TerminalSimpleResponse,
} from '@shared/ipc/terminal'
import { chooseBackend } from './backends'
import { NextTerminalPort } from './next/terminal-next'
import { connectLegacyTerminalPort } from './terminal-port-legacy'

/**
 * **终端与后端之间那一层端口**(T1 · 壳半边,方案
 * `apps/desktop-react/docs/terminal-browser-2026-09.md` §2.1)。
 *
 * ── 一层接口、两套实现(S4-d;正本 `docs/design/rewrite-2026-10/desktop-data-layer.md` §2)──
 * 这只文件只留**接缝**:`TerminalPort` 这张口(终端实例 `content/terminal/session.ts` 与列表读数
 * `terminal-source.ts` 只认它)、测试口与挑选。两套实现:
 *  · 旧后端 `terminal-port-legacy.ts`:`terminalRouter` 七条 + 全局事件 `terminal:data` / `terminal:exit`
 *    (那一侧的判词 —— 为什么不是 `music-port` 的形、为什么按帧名挑、判形 —— 随实现一起搬过去了);
 *  · 新后端 `next/terminal-next.ts`:契约 `terminal`(open / write / resize / close / list / replay)+ 全局流上的
 *    `terminal.output` / `terminal.exited` / `terminal.closed`,断线重连后按序号回放补齐。
 * 挑哪一套只经 `chooseBackend`(判据在 `backends.ts`);组件、注册表、读数一个字不改。
 *
 * ── 惰性建 + 测试口 + HMR 退役 ───────────────────────────────────────────
 * 真实现惰性建(旧那一套要那个连通之后才存在的客户端);`configureTerminalPort`
 * 给测试换实现;模块级那格 `pending` 的寿命就是这个模块实例,所以配一口
 * `resetTerminalPort` 并在 `import.meta.hot.dispose` 里复用它(09-01 立法)。
 * `chooseBackend` 记住的是两只**接上**的函数(无状态),造出来的那一份住在 `pending` 里 ——
 * 所以 `resetTerminalPort` 之后下一次要的人照样拿到一份新的。
 */

/** 一条到了的终端输出。与 `TerminalDataEvent` 同形 —— 全局事件 `extends` 的就是它。 */
export type TerminalDataFact = TerminalDataEvent

/** 一格 PTY 死了。 */
export type TerminalExitFact = TerminalExitEvent

export interface TerminalPort {
  /** 传输面就绪(D0 的 whenConnected)。 */
  ready(): Promise<unknown>
  create(request: TerminalCreateRequest): Promise<TerminalCreateResponse>
  list(): Promise<TerminalListResponse>
  write(terminalId: string, data: string): Promise<TerminalSimpleResponse>
  resize(terminalId: string, cols: number, rows: number): Promise<TerminalSimpleResponse>
  kill(terminalId: string): Promise<TerminalSimpleResponse>
  attach(terminalId: string): Promise<TerminalAttachResponse>
  /**
   * 流控回执。**渲染侧不等它**(`xterm.write` 的回调里发出去就不管了)——
   * 丢一条只是把恢复推迟一拍,attach 的世代协议本来就会把账本清零
   * (判词在 `@shared/ipc/terminal.ts` 的 `ack` 那一段)。
   */
  ack(terminalId: string, bytes: number, generation: number): Promise<TerminalSimpleResponse>
  /** 订这一格的输出。返回退订。 */
  onData(callback: (fact: TerminalDataFact) => void): () => void
  /** 订「哪一格死了」。返回退订。 */
  onExit(callback: (fact: TerminalExitFact) => void): () => void
}

let port: TerminalPort | undefined

/** 测试用:换掉端口实现。传 undefined 恢复真实现。 */
export function configureTerminalPort(next: TerminalPort | undefined): void {
  port = next
}

/** 两套实现各一只「接上」(模块级常量:`chooseBackend` 按工厂身份记住挑中的那一只)。 */
type ConnectTerminalPort = () => Promise<TerminalPort>
const legacyTerminal = (): ConnectTerminalPort => connectLegacyTerminalPort
const nextTerminal = (): ConnectTerminalPort => async () => new NextTerminalPort()

let pending: Promise<TerminalPort> | undefined

export function terminalPort(): Promise<TerminalPort> {
  if (port) return Promise.resolve(port)
  pending ??= chooseBackend({ legacy: legacyTerminal, next: nextTerminal })()
  return pending
}

/** 回到出厂(测试与 HMR 用)。幂等。 */
export function resetTerminalPort(): void {
  port = undefined
  pending = undefined
}

/*
 * 模块级副作用 = 这个模块实例的寿命(09-01 立法)。这只文件只有 `pending` 那一格
 * (惰性建出来的真实现),退役复用已有的那一口拆卸。
 * 生产构建里 `import.meta.hot` 是 undefined,整段被 tree-shake。
 */
if (import.meta.hot) {
  import.meta.hot.dispose(resetTerminalPort)
}
