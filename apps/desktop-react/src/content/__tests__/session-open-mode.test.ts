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

/**
 * **点会话列表一行是什么意思**(C2,正本
 * `apps/desktop-react/docs/session-continuity-2026-09.md` §4)。
 *
 * 用户 09-09 原话:「点击一个 session 的行为还是覆盖,好像没有地方能够控制。」
 * 这一组逐档钉那三档,再逐条钉转正的四条路 —— 每一条都配一句「拆掉即红」的反证
 * (写在各自的用例上)。
 *
 * 树侧那格标记怎么跟着下标走,在 `workbench/__tests__/preview-tab.test.ts`
 * (那一组里一个「会话」的字都没有)。这一组只问**会话这一种内容**的语义。
 */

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
  // 缺省那一档(09-10 起是 `replace`)。每条用例自己 `mode(...)` 声明要问的那一档,
  // 这里只保证每条之间不串味 —— 复位到出厂,不是复位到某一个写死的档。
  useSessionOpenMode.setState({ mode: FACTORY_SESSION_OPEN_MODE, byWorkspace: {} })
  useWorkbenchStore.getState().reset()
  useWorkbenchStore.getState().seed()
  useSessionGroupsStore.setState({ groups: [] })
})

afterEach(() => {
  resetComposerDrafts()
})

describe('三档', () => {
  /*
   * 出厂那一格是**保留键**(`session:new`,播种出来的空脸)。三档一律先把它换掉
   * ——否则每次冷启动点第一条会话都会留下一个点开是空脸的标签(判词在
   * `session-open.ts` 文件头)。所以这三条用例的第一下点击在三档里长得一样,
   * 差别从**第二下**开始。
   */
  it('`replace`(出厂):一直原位换,标签永远一格', () => {
    mode('replace')
    enterSessionInWorkbench(A)
    expect(ids()).toEqual([`session:${A}`])
    enterSessionInWorkbench(B)
    expect(ids()).toEqual([`session:${B}`])
    expect(previewIndexOf(leaf())).toBeUndefined()
  })

  /**
   * **缺省 = 原位换**(09-10 用户改判)。上面那一条自己声明了 `replace`,这一条
   * **一个字都不声明** —— 它问的是「什么都没设过的人点一行会怎样」。
   * 反证:把 `FACTORY_SESSION_OPEN_MODE` 改回 `'preview'` → 第二下之后这里会剩
   * `[session:B]` 但叶上多一格预览标记,`previewIndexOf` 那一句当场红。
   */
  it('缺省(谁都没设过)= 原位换,标签永远一格', () => {
    enterSessionInWorkbench(A)
    expect(ids()).toEqual([`session:${A}`])
    enterSessionInWorkbench(B)
    expect(ids()).toEqual([`session:${B}`])
    expect(previewIndexOf(leaf())).toBeUndefined()
  })

  /*
   * **分屏开着时点另一条会话 = 新开一格**,不是把分屏的一半换掉(2026-11-17 用户:
   * 「我不应该直接把当前的这个 split 选择的这个 session 直接给替换掉」)。
   * 反证:删掉 `openIntoSessionLeaf` 里那段「活动格是复合 → openRef」→ 这一条
   * 会看到两格标签被拆成一格 `session:C`,两半少一半。
   */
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

  /*
   * **多叶分屏(用户实际用的 PaneTree 两片叶)**:A+B 是一个打开项。
   * 选择另一条会话 C = 替换整个打开项,而不是把左格 A 换成 C、留下 C | B。
   * 反证:去掉 `openIntoSessionLeaf` 里那段「中央区多叶 → replaceRegionWithRef」
   * → 这条会读到两片叶(A 被换掉一半),当场红。
   */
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

  /*
   * **合并项本身 = 切整组**:A+B 分屏开着时点这一项(行 id 落在左格 A),
   * 只是把焦点/活动格指到左格,分屏两片叶一个不动。
   */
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

  /*
   * **反证①**(派工令点名的那一条):把 `session-open.previewSeatOf` 拆成
   * 「永远答 null」(= 每次都新开一格)→ 上面这一条当场红:三下点击留下三格标签。
   */

  it('转正之后,下一次点别的会话在它**旁边**新开一格预览', () => {
    mode('preview')
    enterSessionInWorkbench(A)
    // 转正(这里直接调那口;四条路各自的入口在下面一组)。
    promoteSessionSeat(A)
    expect(previewIndexOf(leaf())).toBeUndefined()

    enterSessionInWorkbench(B)
    expect(ids()).toEqual([`session:${A}`, `session:${B}`])
    expect(previewIndexOf(leaf())).toBe(1)

    // 第三条会话接着复用那一格预览位 —— 在干活的那一条一个字都没动。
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
    // 不多开、不原位换:只是点亮那一格。
    expect(ids()).toEqual([`session:${A}`, `session:${B}`])
    expect(leaf().active).toBe(0)
  })

  /*
   * **换完那一格就是活动格**(10-25 用户拍「切到它的对话」)。起因:会话 A 那片叶里
   * 前台是一格文件(整文件视图之类),在列表里点 B,`replace` 档原位把 A 换成 B 却
   * 不点亮它 —— 屏上照旧是那格文件、看不到 B 的对话,环境会话也因此停在 A,改动 /
   * 终端 / 目录瓦开的都是 A 的目录。三档换完都点亮那一格,与「已经开着就跳过去」对齐。
   * 反证:拆掉 `session-open.ts` 里换完之后那句 `activateTab` → 这三条的 active 断言当场红。
   */
  it.each(['replace', 'preview'] as const)('`%s`:前台是一格别的内容时,换完那一格会话就是活动格', (which) => {
    mode(which)
    // `preview` 档里 A 不转正,于是 A 那一格就是预览位 —— 走的是「原位换预览位」那条路。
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
    // 幂等:再发一句不会去动别人。
    promoteSessionSeat(A)
    expect(previewIndexOf(leaf())).toBeUndefined()
  })

  /*
   * **反证②**(派工令点名的那一条):把 `useComposerSend` 里那句
   * `promoteSessionSeat(sessionId)` 拆掉 → 「发一句话之后再点别的会话,这一格
   * 被换掉」——也就是下面这一条的形状:少了转正,`ids()` 只会剩一格。
   * 那一句本身在 `composer/useComposerSend.test.tsx` 里另有一条真发送路的用例。
   */

  it('② 输入框有草稿 → 要换掉它之前先把它转正,另开一格预览', () => {
    mode('preview')
    enterSessionInWorkbench(A)
    saveComposerDraft(A, { html: '<p>还没发出去的话</p>', attachments: [], attOpen: false })

    enterSessionInWorkbench(B)
    // A 那一格留在屏幕上(它有稿),B 开在它旁边并且是新的预览位。
    expect(ids()).toEqual([`session:${A}`, `session:${B}`])
    expect(previewIndexOf(leaf())).toBe(1)
  })

  it('② 的反面:没有稿的那一格照旧被换掉', () => {
    mode('preview')
    enterSessionInWorkbench(A)
    saveComposerDraft(A, { html: '   ', attachments: [], attOpen: false }) // 空稿 = 没有稿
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

    // 同叶换序走的就是拖拽落定那一只(`drop-commit.reorderTab` → `store.moveTab`)。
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
