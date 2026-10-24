import type { SessionEventEnvelope } from '@shared/events/envelope'
import type { SessionStreamPayload } from '@shared/events/envelope'
import type { ChatBackend, ChatRegistryHooks, ChatRoster, ChatSource } from './chat-backend'
import { createChatSource, type LegacyChatMachine } from './chat-machine-legacy'
import { chatPort } from './chat-port'

/**
 * **旧后端那一套聊天实现**(S4-b 笔 1 从 `chat-source.ts` 原样搬来;冻结,只修 bug)。
 *
 * 接缝 `ChatBackend`(`chat-backend.ts`)的两件事:
 *  · 造机器 —— `chat-machine-legacy.ts` 的 `createChatSource`;
 *  · 分推送 —— 旧后端的三路推送(`session:event`、`session:stream`、连接恢复)按
 *    `sessionId` 分给注册表收件人表上那一台。订阅**全进程只有一对**、第一次有机器起底时
 *    才订、幂等;判词与搬家前逐字相同(`chat-source.ts` 文件头 W5-a 那一节)。
 *
 * **只喂自己造的机器**:`machines` 记着这里造过的每一台,收件人表上查到的那一台不在里面
 * 就不喂。进料口是旧机器内部的口,不在 `ChatSource` 上 —— 收件人表交来的是 `ChatSource`,
 * 要经这张表才拿得到带进料口的那一面(就是同一个对象)。用 WeakMap:机器被拆、没人
 * 引用了就自己走,不用第二处记账。
 */

/** 这里造过的机器 → 它带进料口的那一面。 */
const machines = new WeakMap<ChatSource, LegacyChatMachine>()

/** 注册表交来的收件人表(`attach` 时记下;注册表每次交的都是同一张)。 */
let roster: ChatRoster | undefined

/** **全进程只有这一对**推送订阅(见文件头)。 */
let unsubEvent: (() => void) | undefined
let unsubReconnect: (() => void) | undefined
let unsubStream: (() => void) | undefined
let subscribing: Promise<void> | undefined

function createMachine(sessionId: string, registry: ChatRegistryHooks): ChatSource {
  const machine = createChatSource(sessionId, registry)
  machines.set(machine, machine)
  return machine
}

function attach(next: ChatRoster): Promise<void> {
  roster = next
  subscribing ??= (async () => {
    const port = await chatPort()
    await port.ready()
    if (unsubEvent) return
    unsubEvent = port.onSessionEvent(dispatchSessionEvent)
    unsubStream = port.onSessionStream(dispatchSessionStream)
    unsubReconnect = port.onReconnect?.(() => {
      for (const source of roster?.live() ?? []) machines.get(source)?.handleReconnect()
    })
  })()
  return subscribing
}

/**
 * 收件人:这条会话此刻活着的那一台,而且是这里造的。
 *
 * 查表那一半是注册表的(`roster.find`,在册的或停靠着的);这里只多问一句「是不是我造的」。
 */
function find(id: string): LegacyChatMachine | undefined {
  const source = roster?.find(id)
  return source && machines.get(source)
}

/**
 * **分发 —— 从前那两处 `!== get().sessionId` 的过滤,现在是这一句查表**。
 *
 * 收件人不在表上(那条会话既没人在看、也没停在池里)= 丢掉,和从前一模一样;
 * 区别是从前只有「当前那一条」能收,现在每一条活着的会话各收各的。
 */
function dispatchSessionEvent(envelope: SessionEventEnvelope): void {
  find(envelope.sessionId)?.handleEvent(envelope)
}

function dispatchSessionStream(payload: SessionStreamPayload): void {
  find(payload.sessionId)?.handleStream(payload)
}

function unsubscribeAll(): void {
  unsubEvent?.()
  unsubStream?.()
  unsubReconnect?.()
  unsubEvent = undefined
  unsubStream = undefined
  unsubReconnect = undefined
  subscribing = undefined
}

/** 旧后端那一套。只经 `backends.ts` 挑出来用。 */
export const legacyChatBackend: ChatBackend = {
  createMachine,
  attach,
  detach: unsubscribeAll,
}

/**
 * **HMR 退役**(壳 CLAUDE.md 施工纪律,09-01 立法):那一对推送订阅住在这个模块的作用域里,
 * 寿命是「这个模块实例」,所以热更时退掉。复用已有的那一口 `unsubscribeAll`,不写第二套;
 * 它幂等,与注册表 `resetAll` 里那一次 `detach` 撞在一起也无害。
 */
if (import.meta.hot) {
  import.meta.hot.dispose(() => unsubscribeAll())
}
