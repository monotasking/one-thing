import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { seedSessionsSource } from '../../data/__fixtures__/sessions'
import { resetComposerDrafts, saveComposerDraft } from '../../composer/drafts'
import { FACTORY_SESSION_OPEN_MODE, useSessionOpenMode } from '../../data/session-open-mode'
import { useExposeStore } from '../../expose/store'
import { initialExposeState } from '../../expose/transitions'
import { CENTER_REGION } from '../../workbench/regions'
import { useWorkbenchStore } from '../../workbench/store'
import { leavesOf, previewIndexOf, refIdsOf } from '../../workbench/tree'
import '../kinds'
import { enterSessionInWorkbench, openSessionGroup, promoteSessionSeat } from '../session-open'
import { unmergeSessionGroup, useSessionGroupsStore } from '../session-groups'
import { sessionRefOf } from '../session-ref'
import { pairRefOf } from '../kinds/pair-ref'
import type { SessionOpenMode } from '../../data/session-open-mode'
import type { PaneLeafNode, PaneNode } from '../../workbench/tree'


const A = 'os-expose'
const B = 'os-compact'
const C = 'os-search'

const center = (): PaneNode => useWorkbenchStore.getState().regions[CENTER_REGION]
const leaf = (): PaneLeafNode => leavesOf(center())[0]
const ids = (): string[] => refIdsOf(center())

const mode = (next: SessionOpenMode): void => {
  useSessionOpenMode.setState({ mode: next })
}

beforeEach(() => {
  seedSessionsSource()
  resetComposerDrafts()
  useExposeStore.setState({ ...initialExposeState })
  useSessionOpenMode.setState({ mode: FACTORY_SESSION_OPEN_MODE, byWorkspace: {} })
  useWorkbenchStore.getState().reset()
  useWorkbenchStore.getState().seed()
  useSessionGroupsStore.setState({ groups: [] })
})

afterEach(() => {
  resetComposerDrafts()
})

describe('三档', () => {
  it('`replace`(出厂):一直原位换,标签永远一格', () => {
    mode('replace')
    enterSessionInWorkbench(A)
    expect(ids()).toEqual([`session:${A}`])
    enterSessionInWorkbench(B)
    expect(ids()).toEqual([`session:${B}`])
    expect(previewIndexOf(leaf())).toBeUndefined()
  })

  it('缺省(谁都没设过)= 原位换,标签永远一格', () => {
    enterSessionInWorkbench(A)
    expect(ids()).toEqual([`session:${A}`])
    enterSessionInWorkbench(B)
    expect(ids()).toEqual([`session:${B}`])
    expect(previewIndexOf(leaf())).toBeUndefined()
  })

  it('活动格是分屏(两格标签)时,点另一条会话在末尾新开一格,两半原样留着', () => {
    mode('newTab')
    enterSessionInWorkbench(A)
    enterSessionInWorkbench(B)
    mode('replace')
    const store = useWorkbenchStore.getState()
    const leafId = leaf().id
    const atA = leaf().tabs.findIndex((ref) => ref.kind === 'session' && ref.key === A)
    store.pairRefs(leafId, atA, sessionRefOf(B), 'right')
    const made = pairRefOf(sessionRefOf(A), sessionRefOf(B))
    expect(ids()).toEqual([`pair:${made.key}`])

    enterSessionInWorkbench(C)
    expect(ids()).toEqual([`pair:${made.key}`, `session:${C}`])
    expect(leaf().tabs[leaf().active]).toEqual(sessionRefOf(C))
  })

  it('中央区两片叶分屏时,选另一条会话 = 整组替换成单叶 C', () => {
    mode('replace')
    enterSessionInWorkbench(A)
    const leafId = leaf().id
    useWorkbenchStore.getState().splitWithRef(leafId, 'right', sessionRefOf(B))
    expect(leavesOf(center())).toHaveLength(2)

    enterSessionInWorkbench(C)
    expect(leavesOf(center())).toHaveLength(1)
    expect(ids()).toEqual([`session:${C}`])
  })

  it('拆开合并:分屏收成左格,组从账上摘掉', () => {
    mode('replace')
    enterSessionInWorkbench(A)
    useWorkbenchStore.getState().splitWithRef(leaf().id, 'right', sessionRefOf(B))
    useSessionGroupsStore.getState().observe([A, B])

    unmergeSessionGroup([A, B])
    expect(useSessionGroupsStore.getState().groups).toEqual([])
    expect(leavesOf(center())).toHaveLength(1)
    expect(ids()).toEqual([`session:${A}`])
  })

  it('合并项作为一组切回:C 单独在时,openSessionGroup 把 A|B 两片叶摆回来', () => {
    mode('replace')
    enterSessionInWorkbench(A)
    useWorkbenchStore.getState().splitWithRef(leaf().id, 'right', sessionRefOf(B))
    enterSessionInWorkbench(C)
    expect(leavesOf(center())).toHaveLength(1)

    openSessionGroup([A, B])
    expect(leavesOf(center())).toHaveLength(2)
    expect(leavesOf(center()).map((one) => one.tabs[0].key)).toEqual([A, B])
  })

  it('分屏开着时点合并项(左格 A)= 整组仍在,焦点落在左格', () => {
    mode('replace')
    enterSessionInWorkbench(A)
    useWorkbenchStore.getState().splitWithRef(leaf().id, 'right', sessionRefOf(B))
    const left = leavesOf(center())[0]
    enterSessionInWorkbench(A)
    expect(leavesOf(center())).toHaveLength(2)
    expect(useWorkbenchStore.getState().focusLeafId).toBe(left.id)
  })

  it('`newTab`:第二下起在末尾新开一格,一格都不覆盖', () => {
    mode('newTab')
    enterSessionInWorkbench(A)
    expect(ids()).toEqual([`session:${A}`])
    enterSessionInWorkbench(B)
    expect(ids()).toEqual([`session:${A}`, `session:${B}`])
    enterSessionInWorkbench(C)
    expect(ids()).toEqual([`session:${A}`, `session:${B}`, `session:${C}`])
    expect(previewIndexOf(leaf())).toBeUndefined()
  })

  it('`preview`:**复用同一格预览位**,来回切着看标签不增', () => {
    mode('preview')
    enterSessionInWorkbench(A)
    expect(ids()).toEqual([`session:${A}`])
    expect(previewIndexOf(leaf())).toBe(0)

    enterSessionInWorkbench(B)
    expect(ids()).toEqual([`session:${B}`])
    expect(previewIndexOf(leaf())).toBe(0)

    enterSessionInWorkbench(C)
    expect(ids()).toEqual([`session:${C}`])
    expect(previewIndexOf(leaf())).toBe(0)
  })


  it('转正之后,下一次点别的会话在它**旁边**新开一格预览', () => {
    mode('preview')
    enterSessionInWorkbench(A)
    promoteSessionSeat(A)
    expect(previewIndexOf(leaf())).toBeUndefined()

    enterSessionInWorkbench(B)
    expect(ids()).toEqual([`session:${A}`, `session:${B}`])
    expect(previewIndexOf(leaf())).toBe(1)

    enterSessionInWorkbench(C)
    expect(ids()).toEqual([`session:${A}`, `session:${C}`])
    expect(previewIndexOf(leaf())).toBe(1)
  })

  it('已经开着的那一条 → 跳过去(三档同一句,照旧)', () => {
    mode('preview')
    enterSessionInWorkbench(A)
    promoteSessionSeat(A)
    enterSessionInWorkbench(B)
    expect(ids()).toEqual([`session:${A}`, `session:${B}`])

    enterSessionInWorkbench(A)
    expect(ids()).toEqual([`session:${A}`, `session:${B}`])
    expect(leaf().active).toBe(0)
  })

  it.each(['replace', 'preview'] as const)('`%s`:前台是一格别的内容时,换完那一格会话就是活动格', (which) => {
    mode(which)
    enterSessionInWorkbench(A)
    const store = useWorkbenchStore.getState()
    store.openRef({ kind: 'panel', key: 'notifications' }, { region: CENTER_REGION, leafId: leaf().id })
    expect(leaf().tabs[leaf().active]).toEqual({ kind: 'panel', key: 'notifications' })

    enterSessionInWorkbench(B)
    expect(leaf().tabs[leaf().active]).toEqual(sessionRefOf(B))
    expect(ids()).toContain('panel:notifications')
  })

  it('保留键那一格被换掉时同样点亮它', () => {
    mode('replace')
    const store = useWorkbenchStore.getState()
    store.openRef({ kind: 'panel', key: 'notifications' }, { region: CENTER_REGION, leafId: leaf().id })
    expect(leaf().tabs[leaf().active]).toEqual({ kind: 'panel', key: 'notifications' })

    enterSessionInWorkbench(A)
    expect(leaf().tabs[leaf().active]).toEqual(sessionRefOf(A))
  })
})

describe('转正的四条路', () => {
  it('① 发了一句话 → `promoteSessionSeat`(唯一调用点在 composer 的发送成功处)', () => {
    mode('preview')
    enterSessionInWorkbench(A)
    expect(previewIndexOf(leaf())).toBe(0)
    promoteSessionSeat(A)
    expect(previewIndexOf(leaf())).toBeUndefined()
    promoteSessionSeat(A)
    expect(previewIndexOf(leaf())).toBeUndefined()
  })


  it('② 输入框有草稿 → 要换掉它之前先把它转正,另开一格预览', () => {
    mode('preview')
    enterSessionInWorkbench(A)
    saveComposerDraft(A, { html: '<p>还没发出去的话</p>', attachments: [], attOpen: false })

    enterSessionInWorkbench(B)
    expect(ids()).toEqual([`session:${A}`, `session:${B}`])
    expect(previewIndexOf(leaf())).toBe(1)
  })

  it('② 的反面:没有稿的那一格照旧被换掉', () => {
    mode('preview')
    enterSessionInWorkbench(A)
    saveComposerDraft(A, { html: '   ', attachments: [], attOpen: false })
    enterSessionInWorkbench(B)
    expect(ids()).toEqual([`session:${B}`])
  })

  it('③ 把标签拖过 = 结构保证(摘一格再插一格,标记在摘的那一下就没了)', () => {
    mode('preview')
    enterSessionInWorkbench(A)
    promoteSessionSeat(A)
    enterSessionInWorkbench(B)
    const at = previewIndexOf(leaf())!
    expect(at).toBe(1)

    useWorkbenchStore.getState().moveTab(leaf().id, at, 0)
    expect(ids()).toEqual([`session:${B}`, `session:${A}`])
    expect(previewIndexOf(leaf())).toBeUndefined()
  })

  it('④ 右键「保留」= `store.promoteTab`(菜单那一行调的就是它)', () => {
    mode('preview')
    enterSessionInWorkbench(A)
    const at = previewIndexOf(leaf())!
    useWorkbenchStore.getState().promoteTab(leaf().id, at)
    expect(previewIndexOf(leaf())).toBeUndefined()

    enterSessionInWorkbench(B)
    expect(ids()).toEqual([`session:${A}`, `session:${B}`])
  })
})

describe('保留键那一格', () => {
  it('三档一律**原位换**它 —— 冷启动点第一条会话不会留下一个空脸标签', () => {
    for (const each of ['preview', 'newTab', 'replace'] as const) {
      useWorkbenchStore.getState().reset()
      useWorkbenchStore.getState().seed()
  useSessionGroupsStore.setState({ groups: [] })
      mode(each)
      expect(ids()).toEqual([`session:${sessionRefOf('').key}`])
      enterSessionInWorkbench(A)
      expect(ids()).toEqual([`session:${A}`])
    }
  })
})
