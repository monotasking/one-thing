import { SESSION_EVENT_TYPES } from '@shared/events/session-events'
import type { SessionEventEnvelope } from '@shared/events/envelope'
import type { SessionLifecycleEvent } from '@onething/backend-client/events/session-lifecycle'
import { toSessionSummary } from '../expose/projection'
import type { SessionSummary } from '../expose/types'
import type { SessionsBackend, SessionsPushTarget } from './sessions-backend'
import { sessionsPort } from './sessions-port'
import { messageOf } from './kernel'
import type { CreateSessionOutcome, WorkdirOutcome } from './sessions-source'

/**
 * **旧后端那一套会话列表实现**(S4-b 笔 1 从 `sessions-source.ts` 原样搬来;冻结,只修 bug)。
 *
 * 三件事,对应接缝 `SessionsBackend` 的三口:
 *  · 取数 —— `sessions.listMeta` 交下来的全集,投影成 `SessionSummary`;
 *  · 推送判据 —— 旧后端的两路推送(按会话的 `session:event` 信封、从同一条流上认出来的
 *    建 / 删 lifecycle)按判据 a–e 判,结论经 `SessionsPushTarget` 落回 `sessions-source.ts`;
 *  · 建会话 —— 笔 2 从 `sessionMutation.run` 搬来的那两步(建、落目录)。
 *
 * 判据 a–e 的全文、为什么删除走第二条订阅、增量为什么打在全库账上,都写在
 * `sessions-source.ts` 的文件头里;下面注释里说的「文件头」指的就是那里。
 */

/** 会动消息的那批事件 —— 判据 c。 */
const MESSAGE_EVENTS: string[] = [
  SESSION_EVENT_TYPES.MESSAGE_CREATED,
  SESSION_EVENT_TYPES.MESSAGE_USER_CREATED,
  SESSION_EVENT_TYPES.MESSAGE_ASSISTANT_CREATED,
  SESSION_EVENT_TYPES.MESSAGE_UPDATED,
  SESSION_EVENT_TYPES.MESSAGE_DELETED,
  SESSION_EVENT_TYPES.MESSAGES_REPLACED,
  SESSION_EVENT_TYPES.STREAM_COMPLETE,
]

/**
 * 列表那一发(`sessions.listMeta`)。「后端说 `success:false`」在这里是**失败**而不是空列表
 * (判词在 `sessions-source.ts` 的 `sessionsQuery` 上)。
 */
async function fetchSessions(): Promise<SessionSummary[]> {
  const port = await sessionsPort()
  const response = await port.listMeta()
  if (!response.success) throw new Error(response.error || 'sessions.listMeta 未成功')
  return (response.sessions ?? []).map(toSessionSummary)
}

/**
 * 订上旧后端的两路推送。先等端口 ready 再订,交回的函数两路一起退(先退信封那一路,
 * 与搬家前 `reset()` 里的次序相同)。
 */
async function listen(target: SessionsPushTarget): Promise<() => void> {
  const {
    ledger,
    scheduleRefresh,
    patchLedger,
    invalidateMessages,
    invalidateMarkers,
    invalidateChapters,
    removeSessions,
  } = target

  function onEvent(envelope: SessionEventEnvelope): void {
    const { sessionId } = envelope
    const type = envelope.event?.type
    if (!sessionId || typeof type !== 'string') return

    // 删除走另一条订阅(onLifecycle,它还带着级联名单)。这里必须**先挡**:
    // 事件在删除之前发射、级联子会话又常常不在列表里,落到判据 a 就成了
    // 「不认识 = 有人新建了」,一次删除换来一次毫无意义的整表重拉。
    if (type === SESSION_EVENT_TYPES.SESSION_REMOVED) return

    // 判据 a:**全库账**里没有这条 = 有人新建了一条,只能整表重拉。
    // 问账本(`sessionsQuery` 的 data)而不是问屏幕那一份:被形态过滤掉的执行会话、
    // 以及别的工作区里的会话都在账上,它们的事件不该被当成新建(08-31 那张
    // hiddenIds 名单就是干这个的,全库账上线之后它没有存在的理由了)。
    // `listMeta` 本来就不过滤,所以这一问与从前 `ledger.some(id)` 逐字同义。
    const known = ledger().some((s) => s.id === sessionId)
    if (!known) {
      scheduleRefresh()
      return
    }

    // 判据 b:改名自带新名字,一格增量就够。
    if (type === SESSION_EVENT_TYPES.SESSION_RENAMED) {
      const name = (envelope.event as { name?: string }).name
      if (typeof name !== 'string') return
      // 名字没变 = 原样返回那张表 = 连 patch 都不发(见 patchLedger)。
      patchLedger((all) =>
        all.some((s) => s.id === sessionId && s.title !== name)
          ? all.map((s) => (s.id === sessionId ? { ...s, title: name } : s))
          : all,
      )
      return
    }

    // 判据 b′:换模型自带新的 provider/model,同样一格增量就够。
    // 2026-09-26 真机:两个窗格各有一个 composer,在一个窗格里换了模型,另一个窗格的药丸
    // 一直对着旧模型 —— 从前后端改模型只写账、不推送,壳只有自己点的那一下知道结果,
    // 别处(另一个窗格、AI 经资源面、另一个客户端)改的要等下一次整表 `listMeta` 才跟上。
    // 两格是一对,少一格就不认(只说一半的推送没法用);值没变连 patch 都不发(同判据 b)。
    // `sameSession` 本来就比 provider 与 model,所以改了一定重投影。
    if (type === SESSION_EVENT_TYPES.SESSION_MODEL_CHANGED) {
      const { provider, model } = envelope.event as { provider?: unknown; model?: unknown }
      if (typeof provider !== 'string' || typeof model !== 'string') return
      patchLedger((all) =>
        all.some((s) => s.id === sessionId && (s.provider !== provider || s.model !== model))
          ? all.map((s) => (s.id === sessionId ? { ...s, provider, model } : s))
          : all,
      )
      return
    }

    // 判据 c / d:消息动了 → 抬时间 + 作废这条会话的按需缓存。
    if (MESSAGE_EVENTS.includes(type)) {
      // 抬不动就不抬(信封比账上还旧):同样是原样返回,一次白重投影都没有。
      patchLedger((all) =>
        all.some((s) => s.id === sessionId && s.updatedAt < envelope.timestamp)
          ? all.map((s) =>
              s.id === sessionId ? { ...s, updatedAt: Math.max(s.updatedAt, envelope.timestamp) } : s,
            )
          : all,
      )
      /*
       * 作废**无条件**:三份按会话缓存与「这条会话此刻在不在屏上」无关,
       * 少作废一次就会在切回那个工作区时拿一份陈的正文出来画。
       *
       * **本批的规范修正**:从前这里是把那一格整个删掉(`delete messages[id]`),
       * 于是正开着 Quick Look 的人会看见「内容消失 → 骨架 → 重新长出来」。
       * 现在是标脏 —— 有人正订着这一格就后台补拉、旧内容留在屏上(律②),
       * 没人订就只留个脏标记,下一次 `ensureX` 才真去问。
       *
       * `invalidate(key)` 对没建过的键什么都不做,所以「一条从来没人看过的会话
       * 在刷屏」不会在这里凭空建出三格。
       */
      invalidateMessages(sessionId)
      invalidateMarkers(sessionId)
      // 判据 d:章是一轮跑完才推导出来的,所以只有 stream:complete 动它。
      if (type === SESSION_EVENT_TYPES.STREAM_COMPLETE) invalidateChapters(sessionId)
      /*
       * 重投影不在这里发。`patchLedger` 换了账本引用就会 emit,`republish` 那条
       * 订阅接着跑,而它自己会判「屏幕那一份到底变没变」——
       * **别的工作区里的流不该每条 delta 重排一次本区列表**这条闸原样在,
       * 只是判据从手记的一格布尔换成了算出来的事实(见 `republish` 的注释)。
       */
    }
    // 判据 e:其余一律忽略。
  }

  /**
   * 会话被删 → 把事件自带的**整份级联名单**交出去。摘什么、丢什么、通知谁,判词在
   * `sessions-source.ts` 的 `removeSessions` 上。
   */
  function onLifecycle(event: SessionLifecycleEvent): void {
    // `created` 不接:新建仍由判据 a 认出,两个产地说同一件事就会打架(见文件头)。
    if (event.type !== 'deleted') return
    const gone = new Set(event.cascadedSessionIds.filter((id) => typeof id === 'string' && id))
    if (gone.size === 0) return
    removeSessions(gone)
  }

  const port = await sessionsPort()
  await port.ready()
  const unsubscribe = port.onSessionEvent(onEvent)
  const unsubscribeLifecycle = port.onSessionLifecycle(onLifecycle)
  return () => {
    unsubscribe()
    unsubscribeLifecycle()
  }
}

/**
 * 建会话(S4-b 笔 2 从 `sessions-source.ts` 的 `sessionMutation.run` 原样搬来,次序一个字没动):
 * 先建、再落目录。拿端口那一发在 try 之外 —— 它抛就让调用方那一层收(与搬家前同效)。
 */
async function create(input: { spaceId: string; projectId: string | null }): Promise<CreateSessionOutcome> {
  const port = await sessionsPort()
  let created
  try {
    // **归属当场落定**:后端不认识「当前空间」(那是 window 级状态),
    // 所以每次建都得显式带上 —— 漏了这一格,新会话会静默落进 default,
    // 而用户明明站在别的工作区里(Vue 壳 `stores/sessions.ts:699` 同一手)。
    created = await port.create({ workspaceId: input.spaceId })
  } catch (error) {
    return { ok: false, error: messageOf(error) }
  }
  if (!created?.success || !created.session?.id) {
    return { ok: false, error: created?.error || 'sessions.create 未成功' }
  }
  const sessionId = created.session.id
  if (!input.projectId) return { ok: true, sessionId }

  // 落目录失败不回滚(理由见 `CreateSessionOutcome`):会话已经在了,只是没归
  // 到那个项目。但失败**必须说出去** —— 从前这里吞异常、也不看应答的
  // `success:false`,沙箱拒绝(http 面)就这样无声蒸发过一回。
  const landed = await updateWorkdir(port, sessionId, input.projectId)
  return landed.ok ? { ok: true, sessionId } : { ok: true, sessionId, workdirError: landed.error }
}

/**
 * 换目录那一发的两种「没成」收成同一种答案:后端说不行,与端口自己抛。
 * (S4-b 笔 2 从 `sessions-source.ts` 搬来:建会话的第二步与换目录那一口共用它。)
 */
export async function updateWorkdir(
  port: Awaited<ReturnType<typeof sessionsPort>>,
  sessionId: string,
  workingDirectory: string,
): Promise<WorkdirOutcome> {
  try {
    const updated = await port.updateWorkingDirectory(sessionId, workingDirectory)
    if (!updated?.success) {
      return { ok: false, error: updated?.error || 'sessions.updateWorkingDirectory 未成功' }
    }
    return { ok: true }
  } catch (error) {
    return { ok: false, error: messageOf(error) }
  }
}

/** 旧后端那一套。只经 `backends.ts` 挑出来用。 */
export const legacySessionsBackend: SessionsBackend = {
  fetchSessions,
  listen,
  create,
  // S4-d 从 `sessions-source.ts` 的 `sessionMutation` 原样搬来(那一口写的第一步是拿端口,拿不到照旧抛)。
  setWorkdir: async (sessionId, workdir) => updateWorkdir(await sessionsPort(), sessionId, workdir),
  workdirCanBeAddedLater: true,
}
