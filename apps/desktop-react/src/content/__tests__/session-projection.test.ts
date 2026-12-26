import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { seedSessionsSource } from '../../data/__fixtures__/sessions'
import { chatSources } from '../../data/chat-source'
import { useSessionsSource } from '../../data/sessions-source'
import { useExposeStore } from '../../expose/store'
import { initialExposeState } from '../../expose/transitions'
import { CENTER_REGION } from '../../workbench/regions'
import { useWorkbenchStore } from '../../workbench/store'
import { leavesOf, refIdsOf } from '../../workbench/tree'
import '../kinds'
import { dirRef } from '../kinds/dir-ref'
import { refId } from '../../workbench/kinds'
import {
  startSessionProjection,
  stopSessionProjection,
  syncSessionProjection,
} from '../session-projection'
import { currentSessionOf, sessionRefOf } from '../session-ref'
import { enterSessionInWorkbench } from '../session-open'
import type { PaneNode } from '../../workbench/tree'


const A = 'os-expose'
const B = 'os-compact'

const center = (): PaneNode => useWorkbenchStore.getState().regions[CENTER_REGION]
const leaves = () => leavesOf(center())

const ASIDE = 'edge:right' as const
function openAside(ref: Parameters<ReturnType<typeof useWorkbenchStore.getState>['openRef']>[0]): string {
  useWorkbenchStore.getState().openRef(ref, { region: ASIDE })
  return useWorkbenchStore.getState().focusLeafId!
}
const allRefIds = (): string[] =>
  Object.values(useWorkbenchStore.getState().regions).flatMap((tree) => refIdsOf(tree))

beforeEach(() => {
  seedSessionsSource()
  useExposeStore.setState({ ...initialExposeState })
  useWorkbenchStore.getState().reset()
  useWorkbenchStore.getState().seed()
})

afterEach(() => {
  stopSessionProjection()
  chatSources.resetAll()
  useSessionsSource.getState().reset()
})

describe('currentSessionOf:那条从窄到宽的梯子(纯函数)', () => {
  it('① 焦点叶的活动格是会话 → 它', () => {
    const leafId = leaves()[0].id
    useWorkbenchStore.getState().replaceRef(leafId, sessionRefOf(''), sessionRefOf(A))
    expect(currentSessionOf(useWorkbenchStore.getState().regions, leafId)).toBe(A)
  })

  it('② 焦点叶的活动格是文件、叶里还有会话 → 那一格(输入框不失去目标)', () => {
    const leafId = leaves()[0].id
    useWorkbenchStore.getState().replaceRef(leafId, sessionRefOf(''), sessionRefOf(A))
    useWorkbenchStore.getState().openRef({ kind: 'file', key: '/a.ts' }, { leafId })
    expect(leaves()[0].tabs[leaves()[0].active].kind).toBe('file')
    expect(currentSessionOf(useWorkbenchStore.getState().regions, leafId)).toBe(A)
  })

  it('③ 焦点叶根本不装会话 → 回落到阅读序第一片装着会话的叶', () => {
    const first = leaves()[0].id
    useWorkbenchStore.getState().replaceRef(first, sessionRefOf(''), sessionRefOf(A))
    openAside({ kind: 'file', key: '/a.ts' })
    const fileLeaf = useWorkbenchStore.getState().focusLeafId!
    expect(fileLeaf).not.toBe(first)
    expect(currentSessionOf(useWorkbenchStore.getState().regions, fileLeaf)).toBe(A)
  })

  it('④ 一格会话都没有 → 空串(= 从前「还没有当前会话」那一态)', () => {
    useWorkbenchStore.getState().detachRef(`session:new`)
    expect(currentSessionOf(useWorkbenchStore.getState().regions, null)).toBe('')
  })

  it('保留键读作空串 —— 「是会话叶,但还没绑」', () => {
    expect(refIdsOf(center())).toEqual(['session:new'])
    expect(currentSessionOf(useWorkbenchStore.getState().regions, leaves()[0].id)).toBe('')
  })
})

describe('投影:树是事实,`currentSessionId` 是它的影子', () => {
  it('接上之后,换焦点叶那一格当场跟着换', () => {
    const first = leaves()[0].id
    useWorkbenchStore.getState().replaceRef(first, sessionRefOf(''), sessionRefOf(A))
    startSessionProjection()
    expect(useExposeStore.getState().currentSessionId).toBe(A)

    openAside(sessionRefOf(B))
    expect(useExposeStore.getState().currentSessionId).toBe(B)

    useWorkbenchStore.getState().setFocusLeaf(first)
    expect(useExposeStore.getState().currentSessionId).toBe(A)
  })

  it('**反证**:投影不写那一格(退订之后)→ 11 处读点读到的还是旧值', () => {
    const first = leaves()[0].id
    useWorkbenchStore.getState().replaceRef(first, sessionRefOf(''), sessionRefOf(A))
    startSessionProjection()
    expect(useExposeStore.getState().currentSessionId).toBe(A)

    stopSessionProjection()
    openAside(sessionRefOf(B))
    expect(useExposeStore.getState().currentSessionId).toBe(A)
    syncSessionProjection()
    expect(useExposeStore.getState().currentSessionId).toBe(B)
  })

  it('列表点一行 = 焦点会话叶**原位换 ref**(不多开一片)', () => {
    startSessionProjection()
    const first = leaves()[0].id
    enterSessionInWorkbench(A)
    expect(leaves()).toHaveLength(1)
    expect(leaves()[0].id).toBe(first)
    expect(useExposeStore.getState().currentSessionId).toBe(A)

    enterSessionInWorkbench(B)
    expect(leaves()).toHaveLength(1)
    expect(refIdsOf(center())).toEqual([`session:${B}`])
  })

  it('那条会话已经开在另一片叶里 → 点亮它、焦点过去,不再插一格', () => {
    startSessionProjection()
    const first = leaves()[0].id
    useWorkbenchStore.getState().replaceRef(first, sessionRefOf(''), sessionRefOf(A))
    openAside(sessionRefOf(B))
    useWorkbenchStore.getState().setFocusLeaf(first)

    enterSessionInWorkbench(B)
    expect(allRefIds().sort()).toEqual(['panel:sessions', `session:${A}`, `session:${B}`].sort())
    expect(useExposeStore.getState().currentSessionId).toBe(B)
  })
})

describe('envSessionId:环境会话带粘性', () => {
  it('焦点落到**文件叶**时不换根(而 currentSessionId 按梯子回落)', () => {
    const first = leaves()[0].id
    useWorkbenchStore.getState().replaceRef(first, sessionRefOf(''), sessionRefOf(A))
    startSessionProjection()
    openAside(sessionRefOf(B))
    expect(useExposeStore.getState().envSessionId).toBe(B)

    const secondLeaf = useWorkbenchStore.getState().focusLeafId!
    useWorkbenchStore.getState().splitLeaf(secondLeaf, 'col', { kind: 'file', key: '/a.ts' })

    expect(useExposeStore.getState().currentSessionId).toBe(A)
    expect(useExposeStore.getState().envSessionId).toBe(B)
  })

  it('**反证**:去掉粘性(每一拍都跟着 current 走)→ 根会跟着跳到 A', () => {
    const first = leaves()[0].id
    useWorkbenchStore.getState().replaceRef(first, sessionRefOf(''), sessionRefOf(A))
    startSessionProjection()
    openAside(sessionRefOf(B))
    const secondLeaf = useWorkbenchStore.getState().focusLeafId!
    useWorkbenchStore.getState().splitLeaf(secondLeaf, 'col', { kind: 'file', key: '/a.ts' })
    const env = useExposeStore.getState().envSessionId
    const current = useExposeStore.getState().currentSessionId
    expect(env).not.toBe(current)
  })

  it('它指着的那条会话被删了 → 不再粘住(不拿一条死会话去画文件树的根)', () => {
    const first = leaves()[0].id
    useWorkbenchStore.getState().replaceRef(first, sessionRefOf(''), sessionRefOf(A))
    startSessionProjection()
    openAside(sessionRefOf(B))
    const secondLeaf = useWorkbenchStore.getState().focusLeafId!
    useWorkbenchStore.getState().splitLeaf(secondLeaf, 'col', { kind: 'file', key: '/a.ts' })
    expect(useExposeStore.getState().envSessionId).toBe(B)

    useSessionsSource.setState((st) => ({ sessions: st.sessions.filter((s) => s.id !== B) }))
    syncSessionProjection()
    expect(useExposeStore.getState().envSessionId).toBe(A)
  })
})

describe('引用账:树里 ∪ 隐藏表里的那些机器活着', () => {
  it('两片会话叶并排 → 两台机器都在表上', () => {
    const first = leaves()[0].id
    useWorkbenchStore.getState().replaceRef(first, sessionRefOf(''), sessionRefOf(A))
    startSessionProjection()
    openAside(sessionRefOf(B))
    expect(chatSources.ownedIds().sort()).toEqual([A, B].sort())
  })

  it('**藏起来的那一片照样收流**(裁定:hidden 的实例留着)', async () => {
    const first = leaves()[0].id
    useWorkbenchStore.getState().replaceRef(first, sessionRefOf(''), sessionRefOf(A))
    startSessionProjection()
    useWorkbenchStore.getState().openRef(sessionRefOf(B))
    const leaf = leaves()[0]
    useWorkbenchStore.getState().hideTab(leaf.id, leaf.tabs.findIndex((t) => t.key === B))

    expect(useWorkbenchStore.getState().hidden.map((e) => e.ref.key)).toEqual([B])
    await Promise.resolve()
    expect(chatSources.ownedIds()).toContain(B)
  })

  it('关掉(不是藏起来)→ 松手', async () => {
    const first = leaves()[0].id
    useWorkbenchStore.getState().replaceRef(first, sessionRefOf(''), sessionRefOf(A))
    startSessionProjection()
    useWorkbenchStore.getState().openRef(sessionRefOf(B))
    const leaf = leaves()[0]
    useWorkbenchStore.getState().closeTab(leaf.id, leaf.tabs.findIndex((t) => t.key === B))

    await Promise.resolve()
    await Promise.resolve()
    expect(chatSources.ownedIds()).not.toContain(B)
  })
})

describe('伴随面收放是一个不动点(09-23 菜单栏逐帧重建的根因)', () => {
  it('会话乙把目录开进自己那片叶(叶里另有会话甲)→ 环境会话不跳、收放不自激', async () => {
    const first = leaves()[0].id
    useWorkbenchStore.getState().replaceRef(first, sessionRefOf(''), sessionRefOf(NO_DIR))
    useWorkbenchStore.getState().openRef(sessionRefOf(B))
    startSessionProjection()
    expect(useExposeStore.getState().envSessionId).toBe(B)

    const real = useWorkbenchStore.getState().swapCompanions
    let swaps = 0
    useWorkbenchStore.setState({
      swapCompanions: (from, to, env) => {
        swaps += 1
        if (swaps > 40) return
        real(from, to, env)
      },
    })

    const leafId = leaves()[0].id
    useWorkbenchStore.getState().openRef(dirRef(ONE_DIR), { region: CENTER_REGION, leafId })
    for (let i = 0; i < 60; i += 1) await Promise.resolve()

    expect(swaps).toBeLessThanOrEqual(1)
    expect(useExposeStore.getState().envSessionId).toBe(B)
    const leaf = leaves()[0]
    expect(leaf.tabs[leaf.active]).toEqual(dirRef(ONE_DIR))
    expect(refIdsOf(center())).toContain(refId(dirRef(ONE_DIR)))
  })
})

const ONE_DIR = '/Users/dev/code/start-electron'
const NO_DIR = 'lo-notes'
