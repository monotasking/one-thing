import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import {
  ONETHING_DIR,
  SESSION_META,
  seedSessionsSource,
  TRANSREADER_DIR,
} from '../../data/__fixtures__/sessions'
import { configureSessionsPort } from '../../data/sessions-port'
import { useSessionsSource } from '../../data/sessions-source'
import type { SessionLifecycleEvent } from '@onething/backend-client/events/session-lifecycle'
import { useExposeStore } from '../../expose/store'
import { initialExposeState } from '../../expose/transitions'
import { CENTER_REGION } from '../../workbench/regions'
import { useWorkbenchStore } from '../../workbench/store'
import { refIdsOf } from '../../workbench/tree'
import { refId } from '../../workbench/kinds'
import '../kinds'
import { dirRef } from '../kinds/dir-ref'
import { diffRef } from '../kinds/diff-ref'
import { fileRef } from '../viewer/open-target'
import {
  companionEnvOf,
  companionScopeOf,
  scheduleCompanionSwap,
  startCompanionUpkeep,
  stopCompanionUpkeep,
} from '../session-companions'
import { sessionRefOf } from '../session-ref'
import type { PaneNode } from '../../workbench/tree'

/**
 * **伴随面在内容层这一侧**(C3,正本
 * `apps/desktop-react/docs/session-continuity-2026-09.md` §3)。
 *
 * 收 / 放 / 继承那四条规则在 `workbench/__tests__/companions.test.ts`(那一组里
 * 一个「目录」「文件」的字都没有)。这一组问**这一侧**答的三句:
 *  ① 进场那条会话的 workdir / 作用域是哪一个(`companionEnvOf` 读的是会话名册);
 *  ② 同一个 workdir 切会话不收不放,不同 workdir 才收放(2026-10-27);
 *  ③ 换的那一拍排在微任务里,一拍里连换两次只跑一遍(起点是第一个 from)。
 */

const A = 'os-provider'
const B = 'os-toolkit'
const OTHER = 'tr-menubar'

const center = (): PaneNode => useWorkbenchStore.getState().regions[CENTER_REGION]
const ids = (): string[] => refIdsOf(center())
const leafId = (): string => useWorkbenchStore.getState().focusLeafId ?? ''

/** 让微任务队列跑一轮。 */
const settle = () => new Promise<void>((resolve) => queueMicrotask(resolve))

/**
 * 「会话真的被删了」那一发。走的是**真路** —— 端口把 `onSessionLifecycle` 的回调
 * 交出来,`sessions-source` 自己判 `deleted`、自己发 `onSessionsDeleted`。
 * 手写一个测试专用的写口等于让这条判据多一个不经过真实路径的产地。
 */
let emitLifecycle: ((event: SessionLifecycleEvent) => void) | undefined

beforeEach(() => {
  emitLifecycle = undefined
  useSessionsSource.getState().reset()
  configureSessionsPort({
    ready: async () => undefined,
    listMeta: async () => ({ success: true, sessions: SESSION_META }),
    getSegments: async () => ({ success: true, segments: [] }),
    getMessagesPage: async () => ({ success: true, messages: [] }),
    getUserMarkers: async () => ({ success: true, markers: [] }),
    create: async () => ({ success: false, error: 'not stubbed' }),
    updateWorkingDirectory: async () => ({ success: true }),
    updatePin: async () => ({ success: true }),
    rename: async () => ({ success: true }),
    delete: async () => ({ success: true }),
    onSessionEvent: () => () => undefined,
    onSessionLifecycle: (callback) => {
      emitLifecycle = callback
      return () => {
        emitLifecycle = undefined
      }
    },
  })
  seedSessionsSource()
  useExposeStore.setState({ ...initialExposeState })
  useWorkbenchStore.getState().reset()
  useWorkbenchStore.getState().seed()
})

afterEach(() => {
  stopCompanionUpkeep()
  useSessionsSource.getState().reset()
})

describe('companionEnvOf:workdir 与作用域', () => {
  it('绑了工作目录的会话答那个目录;**同一个 workdir 共用一个 scope**', () => {
    expect(companionEnvOf(A)).toEqual({
      sessionId: A,
      workdir: ONETHING_DIR,
      scope: companionScopeOf(A, ONETHING_DIR),
    })
    expect(companionEnvOf(B).scope).toBe(companionEnvOf(A).scope)
    expect(companionEnvOf(OTHER).scope).toBe(companionScopeOf(OTHER, TRANSREADER_DIR))
    // 名册上没有它(刚删 / 还没到)= 没有 workdir,于是什么都不继承。
    expect(companionEnvOf('ghost')).toEqual({ sessionId: 'ghost', workdir: null, scope: 'session:ghost' })
    expect(companionEnvOf('')).toEqual({ sessionId: '', workdir: null, scope: '' })
  })
})

describe('scheduleCompanionSwap:按作用域收放', () => {
  it('同一个 workdir 的会话:**不收不放**,目录与文件原地不动', async () => {
    const host = leafIdOfSessionLeaf()
    const store = useWorkbenchStore.getState()
    store.openRef(dirRef(ONETHING_DIR), { region: CENTER_REGION, leafId: host })
    store.openRef(fileRef(`${ONETHING_DIR}/a.ts`), { region: CENTER_REGION, leafId: host })
    const before = ids()

    scheduleCompanionSwap(A, B)
    expect(ids()).toEqual(before)
    await settle()
    // scope 一样,账本一格都不写 —— 那几格本来就是这个工作目录的。
    expect(useWorkbenchStore.getState().sessionCompanions).toEqual({})
    expect(ids()).toEqual(before)
  })

  it('不同 workdir:甲的收进账,乙**不自动**开目录 / 文件(seed 已退役)', async () => {
    const host = leafIdOfSessionLeaf()
    const store = useWorkbenchStore.getState()
    store.openRef(dirRef(ONETHING_DIR), { region: CENTER_REGION, leafId: host })
    store.openRef(fileRef(`${ONETHING_DIR}/a.ts`), { region: CENTER_REGION, leafId: host })

    scheduleCompanionSwap(A, OTHER)
    await settle()

    const ledger = useWorkbenchStore.getState().sessionCompanions
    expect(ledger[companionScopeOf(A, ONETHING_DIR)].seats.map((seat) => seat.ref))
      .toEqual([dirRef(ONETHING_DIR), fileRef(`${ONETHING_DIR}/a.ts`)])
    // 乙的 workdir 没有别的东西可继承 —— 这正是「新建 / 切过去不要自动开目录」。
    expect(ids()).toEqual([refId(sessionRefOf(''))])
  })

  it('切回旧 workdir:那几格按记录原位放回来', async () => {
    const host = leafIdOfSessionLeaf()
    const store = useWorkbenchStore.getState()
    store.openRef(dirRef(ONETHING_DIR), { region: CENTER_REGION, leafId: host })
    store.openRef(fileRef(`${ONETHING_DIR}/a.ts`), { region: CENTER_REGION, leafId: host })
    const before = ids()

    scheduleCompanionSwap(A, OTHER)
    await settle()
    scheduleCompanionSwap(OTHER, A)
    await settle()

    expect(ids()).toEqual(before)
  })

  it('改动面同理:不同 workdir 不自动开,切回去才回来', async () => {
    const host = leafIdOfSessionLeaf()
    useWorkbenchStore.getState().openRef(diffRef(ONETHING_DIR), { region: CENTER_REGION, leafId: host })

    scheduleCompanionSwap(A, OTHER)
    await settle()
    expect(ids()).toEqual([refId(sessionRefOf(''))])
    expect(useWorkbenchStore.getState().sessionCompanions[companionScopeOf(A, ONETHING_DIR)].seats.map((seat) => seat.ref))
      .toEqual([diffRef(ONETHING_DIR)])

    scheduleCompanionSwap(OTHER, A)
    await settle()
    expect(ids()).toContain(refId(diffRef(ONETHING_DIR)))
  })

  it('一拍里连换两次:中间那条会话没人看见过,只跑一遍', async () => {
    const host = leafIdOfSessionLeaf()
    useWorkbenchStore.getState().openRef(dirRef(ONETHING_DIR), { region: CENTER_REGION, leafId: host })

    scheduleCompanionSwap(A, B)
    scheduleCompanionSwap(B, OTHER)
    await settle()

    const ledger = useWorkbenchStore.getState().sessionCompanions
    // 起点是这一批的第一个 from —— 甲那个 workdir 名下有那棵目录树。
    expect(ledger[companionScopeOf(A, ONETHING_DIR)].seats.map((seat) => seat.ref)).toEqual([dirRef(ONETHING_DIR)])
    // 中间那条**没有多出一格账**:它与甲同一个 workdir,共用这一格。
    expect(Object.keys(ledger)).toEqual([companionScopeOf(A, ONETHING_DIR)])
    expect(ids()).toEqual([refId(sessionRefOf(''))])
  })

  it('from === to 压根不排', async () => {
    const regions = useWorkbenchStore.getState().regions
    scheduleCompanionSwap(A, A)
    await settle()
    expect(useWorkbenchStore.getState().regions).toBe(regions)
  })
})

describe('startCompanionUpkeep:会话被删 → 记录一起删', () => {
  it('没有 workdir 的会话:删掉后它自己那份记录当场没了', async () => {
    await useSessionsSource.getState().start()
    const host = leafIdOfSessionLeaf()
    useWorkbenchStore.getState().openRef(dirRef(ONETHING_DIR), { region: CENTER_REGION, leafId: host })
    // 随手记没有工作目录,作用域就是它自己的会话 id。
    scheduleCompanionSwap('lo-notes', A)
    await settle()
    expect('session:lo-notes' in useWorkbenchStore.getState().sessionCompanions).toBe(true)

    startCompanionUpkeep()
    emitLifecycle?.({ type: 'deleted', sessionId: 'lo-notes', cascadedSessionIds: ['lo-notes'] })
    expect('session:lo-notes' in useWorkbenchStore.getState().sessionCompanions).toBe(false)
  })

  it('同一个 workdir 还有别的会话时,那份记录不删', async () => {
    await useSessionsSource.getState().start()
    const host = leafIdOfSessionLeaf()
    useWorkbenchStore.getState().openRef(dirRef(ONETHING_DIR), { region: CENTER_REGION, leafId: host })
    scheduleCompanionSwap(A, OTHER)
    await settle()
    const scope = companionScopeOf(A, ONETHING_DIR)
    expect(scope in useWorkbenchStore.getState().sessionCompanions).toBe(true)

    startCompanionUpkeep()
    emitLifecycle?.({ type: 'deleted', sessionId: A, cascadedSessionIds: [A] })
    // B 还在同一个 workdir,目录树继续归这个工作目录。
    expect(scope in useWorkbenchStore.getState().sessionCompanions).toBe(true)
  })

  it('退役之后不再收 —— 模块级订阅的寿命是这个模块实例', async () => {
    await useSessionsSource.getState().start()
    const host = leafIdOfSessionLeaf()
    useWorkbenchStore.getState().openRef(dirRef(ONETHING_DIR), { region: CENTER_REGION, leafId: host })
    scheduleCompanionSwap('lo-notes', A)
    await settle()

    startCompanionUpkeep()
    stopCompanionUpkeep()
    emitLifecycle?.({ type: 'deleted', sessionId: 'lo-notes', cascadedSessionIds: ['lo-notes'] })
    expect('session:lo-notes' in useWorkbenchStore.getState().sessionCompanions).toBe(true)
  })
})

describe('工作目录变了:作用域跟着换', () => {
  it('同一会话换到新 workdir:旧 workdir 收进账,新 workdir 从空开始', async () => {
    await useSessionsSource.getState().start()
    useExposeStore.setState({ envSessionId: A })
    startCompanionUpkeep()
    const host = leafIdOfSessionLeaf()
    useWorkbenchStore.getState().openRef(dirRef(ONETHING_DIR), { region: CENTER_REGION, leafId: host })

    const next = useSessionsSource.getState().sessions.map((session) =>
      session.id === A ? { ...session, projectId: '/Users/dev/code/another' } : session,
    )
    useSessionsSource.setState({ sessions: next })
    await settle()

    expect(useWorkbenchStore.getState().sessionCompanions[companionScopeOf(A, ONETHING_DIR)].seats.map((seat) => seat.ref))
      .toEqual([dirRef(ONETHING_DIR)])
    // 新 workdir 没有记录,也不按种类继承 —— 一格都不开。
    expect(ids()).toEqual([refId(sessionRefOf(''))])
  })
})

/** 中央区那片会话叶的 id(播种出来的那一片)。 */
function leafIdOfSessionLeaf(): string {
  const id = leafId()
  if (id) return id
  const store = useWorkbenchStore.getState()
  store.setFocusLeaf(firstLeafId(store.regions[CENTER_REGION]))
  return useWorkbenchStore.getState().focusLeafId ?? ''
}

function firstLeafId(node: PaneNode): string {
  return node.kind === 'leaf' ? node.id : firstLeafId(node.a)
}
