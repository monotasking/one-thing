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
import { browserRef } from '../browser/browser-ref'
import {
  companionEnvOf,
  companionScopeOf,
  ownCompanionScopeOf,
  scheduleCompanionSwap,
  startCompanionUpkeep,
  stopCompanionUpkeep,
} from '../session-companions'
import { sessionRefOf } from '../session-ref'
import type { PaneNode } from '../../workbench/tree'


const A = 'os-provider'
const B = 'os-toolkit'
const OTHER = 'tr-menubar'

const center = (): PaneNode => useWorkbenchStore.getState().regions[CENTER_REGION]
const ids = (): string[] => refIdsOf(center())
const leafId = (): string => useWorkbenchStore.getState().focusLeafId ?? ''

const settle = () => new Promise<void>((resolve) => queueMicrotask(resolve))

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
      ownScope: ownCompanionScopeOf(A),
    })
    expect(companionEnvOf(B).scope).toBe(companionEnvOf(A).scope)
    expect(companionEnvOf(OTHER).scope).toBe(companionScopeOf(OTHER, TRANSREADER_DIR))
    expect(companionEnvOf('ghost')).toEqual({ sessionId: 'ghost', workdir: null, scope: 'session:ghost', ownScope: 'own:ghost' })
    expect(companionEnvOf('')).toEqual({ sessionId: '', workdir: null, scope: '' })
  })
})

describe('网页归会话(标签整理第二期 ④)', () => {
  it('同一个 workdir 的两条会话:目录原地不动,网页**各记各的**', async () => {
    const host = leafIdOfSessionLeaf()
    const store = useWorkbenchStore.getState()
    store.openRef(dirRef(ONETHING_DIR), { region: CENTER_REGION, leafId: host })
    store.openRef(browserRef('page-a'), { region: CENTER_REGION, leafId: host })
    const before = ids()

    scheduleCompanionSwap(A, B)
    await settle()
    expect(ids()).toContain(refId(dirRef(ONETHING_DIR)))
    expect(ids()).not.toContain(refId(browserRef('page-a')))
    expect(useWorkbenchStore.getState().sessionCompanions[ownCompanionScopeOf(A)].seats.map((seat) => seat.ref))
      .toEqual([browserRef('page-a')])

    scheduleCompanionSwap(B, A)
    await settle()
    expect(ids()).toEqual(before)
    expect(useWorkbenchStore.getState().sessionCompanions[ownCompanionScopeOf(A)]).toBeUndefined()
  })

  it('不在场的会话开的网页记进它名下;那一格关掉了就从账上划掉', () => {
    const store = useWorkbenchStore.getState()
    store.stashCompanionRef(ownCompanionScopeOf(OTHER), browserRef('page-o'))
    expect(ids()).not.toContain(refId(browserRef('page-o')))
    expect(useWorkbenchStore.getState().sessionCompanions[ownCompanionScopeOf(OTHER)].seats.map((seat) => seat.ref))
      .toEqual([browserRef('page-o')])
    useWorkbenchStore.getState().dropStashedRef(refId(browserRef('page-o')))
    expect(useWorkbenchStore.getState().sessionCompanions[ownCompanionScopeOf(OTHER)].seats).toEqual([])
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
    expect(ledger[companionScopeOf(A, ONETHING_DIR)].seats.map((seat) => seat.ref)).toEqual([dirRef(ONETHING_DIR)])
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
    expect(ids()).toEqual([refId(sessionRefOf(''))])
  })
})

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
