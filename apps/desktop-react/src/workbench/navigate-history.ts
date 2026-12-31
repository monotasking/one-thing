import { create } from 'zustand'
import { currentSpaceId, subscribeCurrentSpace, useCurrentSpaceId } from '../workspace/current'
import { refId, restoreContent, snapshotContent } from './kinds'
import { CENTER_REGION, type RegionId } from './regions'
import { regionOfLeafIn, useWorkbenchStore, type HiddenEntry } from './store'
import { findLeaf, leavesOf, regionsInReadOrder, seatOfRefIn, type PaneNode } from './tree'
import type { ContentRef } from './kinds'

/**
 * **「刚才看过什么」—— 顶栏那对 `< >` 的账**(2026-11-28)。
 *
 * ── 一句话 ────────────────────────────────────────────────────────────
 * 屏幕上「当前是什么内容」每变一次(切会话、开一格、切标签、拖一格过来、唤一块
 * 瓦),就往这一步的栈上压一条;**后退 / 前进**就是沿着这本账走。回去的那一格
 * 如果还在树上,就点亮它;已经被换掉的,就**把它重新打开**(下面那条)。
 *
 * ── 五条判据(每条都有别的写法,选中的理由写在这儿)─────────────────────
 *  ① **记「当前」的变化,不在每个入口各写一遍**。当前 = **某一片叶的活动格**
 *    (中央 / 架子 / 浮窗都算),它是树上的纯事实(快照在 `snapshotLeaves` 上),
 *    所以订阅 store 一处就够;各个打开入口将来收口到 `navigate.ts` 时,这本账
 *    一行都不用改。**焦点搬家不是导航** —— 判据是「哪片叶的活动格换了人」。
 *  ② **「关掉」与「换掉」不是一回事**。关掉当前格之后活动格会退到邻居,那不是
 *    一次「去别处」,所以栈顶那张**换成**新的当前(关掉的那一格离开账本);
 *    关掉**别的窗口**露脸的那一格不会碰这本账;拖一格到别的窗口是搬家,也不是
 *    导航(源叶的邻格不记,目的地那一条按新叶记);
 *    而原位替换(`replaceRef`:缺省的「打开会话」就是它)是一次**导航**,它照样
 *    压一条 —— 否则最常走的那条路上永远没有后退。两者的判据是**叶子上的格数**:
 *    同一个叶子、格数没变 = 换掉了一格(压条);格数少了 / 叶换了 = 关掉(换栈顶)。
 *  ③ **回去的那一格不在了,就重开它**。既然②把「换掉」的留在账上,后退就必须
 *    能把它请回来 —— 用种类自述的 `snapshot` / `restore`(关掉的是终端就起一台
 *    新的、是文件就重开查看器),摆在它原来那片叶的那个位置。**关掉当前那一格**
 *    不进账(②),所以主流程里「关一格再后退把它复活」走不到;**关掉别处的一格**
 *    会留在账上,后退会把它重开 —— 这一版的账只认内容,认不出那一格是被谁关的
 *    (拿到那个信号要给 `closeTab` 那一族加事件源,不值)。接受。
 *    **12-31 改**(标签整理第一期):重开只用在「被此刻这一格原位换掉」的那一格,而且是**顶回
 *    原位**(`replaceRef`),不再插一格新的 —— 后退 / 前进从此不改标签数。别处关掉的那一格
 *    走账时跳过(判词在 `goTo`)。
 *  ④ **按空间各一本**。换空间 = 换一整套家具,历史跟着换(与 `WORKBENCH_PER_SPACE`
 *    同一条判据)。换空间那一拍不记一条 —— 否则在新空间的第一次后退会跳回旧空间的会话。
 *  ⑤ **不落盘**。与 `closedTabs` 同一条:「刚走过哪几处」是关于这一段操作的话,
 *    不是用户摆好的家具。重启之后从头记。
 *
 * ── 与 `closedTabs` 的分工 ─────────────────────────────────────────────
 * `closedTabs` 记的是**被关掉**的那一格(⌘⇧T 重开它);这本账记的是**此刻在看**
 * 的那一格(后退回去)。两边都用 `snapshot` / `restore`,但账不同、寿命不同。
 *
 * ── 只记「格子」,不记版式 ─────────────────────────────────────────────
 * 一条账记的是一格内容,不是当时那棵树。所以「A+B 分屏」被 C 整片替换掉之后,
 * 后退回到的是 C 之前那一格,不是那个分屏 —— 版式恢复是另一件事(要记整棵树),
 * 这一版**不做**。
 */

/** 栈深。10 是「刚关掉的」那个预算;这里记的是一段阅读路径,给 100。 */
export const NAV_HISTORY_DEPTH = 100

/** 账上的一格。`snapshot` 与 ⌘⇧T 那份影同一套(种类自述,缺席就是 ref 自己)。 */
export interface NavEntry {
  readonly target: string
  readonly kind: string
  readonly region: RegionId
  readonly leafId: string
  /** 它当时坐在那片叶的第几格;重开时摆回这里(越界由 `insertTab` 夹到末尾)。 */
  readonly index: number
  readonly snapshot: unknown
  readonly at: number
  /**
   * 这一格是**原位换掉**上一格进来的(12-31):记着被换掉的那一格。后退 / 前进在这两格之间走时
   * 就原位换回去,不往标签栏里加格;别的「不在树上」的格(被关掉的)走账时跳过。
   */
  readonly replaced?: string
}

export interface NavStack {
  readonly entries: readonly NavEntry[]
  /** 此刻站在第几格。前进栈 = `cursor` 之后那几格。 */
  readonly cursor: number
  /**
   * **这一格还是开机那个起点、用户还没真的去过别处**(2026-12-02)。
   * 只在 `seed` 时为 true;第一次导航之后永远是 false。判词在 `push` 的
   * 「起点不是一处地方」那一支 —— 少了它,每次原位换会话都会被当成「换掉起点」,
   * 账上永远只有一格,`back` 恒 absent(真机复现过)。
   */
  readonly origin?: true
}

/** 后退 / 前进这一下真的做了什么。`null` = 没有可去的地方 / 那一种已经认不出来了。 */
export interface NavStep {
  readonly target: string
  readonly region: RegionId
  readonly leafId: string
}

interface NavHistoryState {
  readonly bySpace: Readonly<Record<string, NavStack>>
}

const EMPTY_STACK: NavStack = { entries: [], cursor: -1 }

/**
 * 这本账的 store。**没有 persist**:判据④⑤都写在文件头上。
 *
 * 它是 zustand 而不是一个裸模块变量,理由只有一个:顶栏那两颗钮要跟着
 * 「能不能退」翻面 —— 订阅口总得有一个。
 */
export const useNavigateHistoryStore = create<NavHistoryState>(() => ({ bySpace: {} }))

/** 「当前」那一格。`ref` 为 null = 焦点叶(或回落的中央叶)是空叶(冷启动 / 全关掉的那一瞬)。 */
export interface Current {
  readonly spaceId: string
  readonly region: RegionId
  readonly leafId: string
  readonly ref: ContentRef | null
  /** 它在这片叶的第几格(空叶 = -1)。 */
  readonly index: number
  /** 这片叶此刻的每一格。判据②靠它比「格数变没变」。 */
  readonly leafTabs: readonly string[]
}

let reveal: (region: RegionId) => void = () => undefined
/** 上一拍的**每一片叶**:导航判据是「哪片叶的活动格换了人」,不是「焦点在哪」。 */
let lastLeaves = new Map<string, LeafMark>()
let lastSpaceId = ''
let moving = false
let offWorkbench: (() => void) | null = null
let offSpace: (() => void) | null = null

/* ── 读「当前」 ──────────────────────────────────────────────────────────── */

/**
 * 此刻**焦点叶**在看的那一格。只在开机 / 换空间时垫起点用 —— 记账本身不读它
 * (读的是下面那张「每片叶的活动格」快照)。
 *
 * ── 2026-12-02:为什么不能再拿焦点叶当「当前」 ────────────────────────────
 * 用户报「navigate 现在没用,没办法回到上一个 tab」。病根在**焦点**不等于**导航**:
 * 鼠标点到左架子的会话列表 / 任何一块面板,焦点就搬过去,于是「打开会话总览」被
 * 记成一次导航;第一次后退落到 `panel:sessions`,主区一像素不动。
 *
 * 现在「哪一次算导航」由**每一片叶的活动格变没变**回答(见 `onChange`)。焦点搬家
 * 不碰任何一片叶的活动格,因此不再记账;而浮窗 / 架子里的 tab 切换是某一格真正
 * 换了人,照记 —— 用户问的「其他窗口的 tab 没有追踪吗」就是这一格。
 */
export function currentOf(): Current | null {
  const spaceId = currentSpaceId()
  const { regions, focusLeafId } = useWorkbenchStore.getState()
  const region = focusLeafId ? regionOfLeafIn(regions, focusLeafId) : null
  const tree = regions[region ?? CENTER_REGION]
  if (!tree) return null
  const leaf = (focusLeafId ? findLeaf(tree, focusLeafId) : null) ?? leavesOf(tree)[0] ?? null
  if (!leaf) return null
  const ref = leaf.tabs[leaf.active] ?? null
  return {
    spaceId,
    region: region ?? CENTER_REGION,
    leafId: leaf.id,
    ref,
    index: ref ? leaf.active : -1,
    leafTabs: leaf.tabs.map(refId),
  }
}

/** 一片叶此刻的活动格。`tabs` 留着判「关掉」与「换掉」:格数少了 = 关,没少 = 导航。 */
interface LeafMark {
  readonly region: RegionId
  readonly leafId: string
  readonly ref: ContentRef | null
  readonly index: number
  readonly tabs: readonly string[]
}

function currentOfMark(mark: LeafMark): Current {
  return {
    spaceId: currentSpaceId(),
    region: mark.region,
    leafId: mark.leafId,
    ref: mark.ref,
    index: mark.index,
    leafTabs: mark.tabs,
  }
}

/**
 * **全壳每一片叶的活动格**(中央、四条边、每一扇浮窗)。读序是 `regionsInReadOrder`,
 * 与 `seatOfRefIn` 同一句 —— `Object.keys` 的次序不是判据。
 */
function snapshotLeaves(regions: Readonly<Record<string, PaneNode>>): Map<string, LeafMark> {
  const out = new Map<string, LeafMark>()
  for (const region of regionsInReadOrder(regions)) {
    const tree = regions[region]
    if (!tree) continue
    for (const leaf of leavesOf(tree)) {
      const ref = leaf.tabs[leaf.active] ?? null
      out.set(leaf.id, {
        region: region as RegionId,
        leafId: leaf.id,
        ref,
        index: ref ? leaf.active : -1,
        tabs: leaf.tabs.map(refId),
      })
    }
  }
  return out
}

/** 账上**当前游标**那一格的目标。后退到中间之后,新的导航也从这一格往后算。 */
function cursorTarget(spaceId: string): string | null {
  const stack = useNavigateHistoryStore.getState().bySpace[spaceId]
  return stack?.entries[stack.cursor]?.target ?? null
}

/** 这一格还开在某处吗。**隐藏着也算开着**(实例还在,后退回去时请回来)。 */
function openIn(
  regions: Readonly<Record<string, PaneNode>>,
  hidden: readonly HiddenEntry[],
  target: string,
): boolean {
  if (seatOfRefIn(regions, target) !== null) return true
  return hidden.some((entry) => refId(entry.ref) === target)
}

/* ── 写账 ────────────────────────────────────────────────────────────────── */

function setStack(spaceId: string, stack: NavStack): void {
  useNavigateHistoryStore.setState((st) => ({ bySpace: { ...st.bySpace, [spaceId]: stack } }))
}

/** 第一次进某个空间时,把「此刻在看的那一格」垫成起点 —— 否则第一下后退是空的。 */
function seed(current: Current | null): void {
  if (!current?.ref) return
  const stack = useNavigateHistoryStore.getState().bySpace[current.spaceId]
  if (stack && stack.entries.length > 0) return
  setStack(current.spaceId, { entries: [entryOf(current)], cursor: 0, origin: true })
}

function entryOf(current: Current): NavEntry {
  const ref = current.ref as ContentRef
  return {
    target: refId(ref),
    kind: ref.kind,
    region: current.region,
    leafId: current.leafId,
    index: Math.max(0, current.index),
    snapshot: snapshotContent(ref),
    at: Date.now(),
  }
}

/**
 * 压一条。**前进栈在这一下作废**(浏览器语义:往新地方走之后「前进」没有对象)。
 *
 * `close` = 这一下是**关掉账顶那一格**之后活动格退到邻居,不是一次「去别处」:
 * 栈顶换成新的当前,关掉的那一格离开账本(⌘⇧T 才是「重开刚关掉的」那条路)。
 * 关掉**别的窗口**里的一格不是导航 —— 那种调用在 `onChange` 里就被挡掉了,
 * 不进这里。
 */
function push(next: Current, previous: Current | null, close: boolean): void {
  const ref = next.ref as ContentRef
  const stack = useNavigateHistoryStore.getState().bySpace[next.spaceId] ?? EMPTY_STACK
  const head = stack.entries.slice(0, stack.cursor + 1)
  if (head[head.length - 1]?.target === refId(ref)) return
  const { regions, hidden } = useWorkbenchStore.getState()
  const previousTarget = previous?.ref ? refId(previous.ref) : null
  const previousOpen = previousTarget === null || openIn(regions, hidden, previousTarget)
  const tracked = previousTarget !== null && previousTarget === (head[head.length - 1]?.target ?? null)
  const replaced = !close && tracked && !previousOpen && previousTarget !== null ? previousTarget : null
  const entry = replaced ? { ...entryOf(next), replaced } : entryOf(next)
  const first = stack.origin === true
  let entries: readonly NavEntry[]
  if (head.length === 0) {
    entries = [entry]
  } else if (close) {
    const before = head.slice(0, -1)
    entries = before[before.length - 1]?.target === entry.target ? before : [...before, entry]
  } else if (first && tracked && !previousOpen) {
    /*
     * **起点不是一处地方**(2026-12-02)。开机那一格是还没绑会话的占位格
     * (`session:new`);第一次打开会话把它原位换掉(或关掉)—— 那时账上只有它
     * 一格、而且用户还没真的去过别处( `origin` )。把它换成新的这一格,而不是
     * 压一条:否则退到头会凭空重开出一格「New session」。**只有第一次**:
     * `origin` 一落就不再是起点,之后每次原位换会话都照常压条(后退才回得去)。
     */
    entries = [entry]
  } else {
    entries = [...head, entry]
  }
  if (entries.length > NAV_HISTORY_DEPTH) entries = entries.slice(entries.length - NAV_HISTORY_DEPTH)
  setStack(next.spaceId, { entries, cursor: entries.length - 1 })
}

/* ── 走账 ────────────────────────────────────────────────────────────────── */

/**
 * 把这一格摆到眼前。三档,次序即语义:
 *  ① 在树上 → 点亮它;藏着 → 请回来;
 *  ② 哪儿都不在,而且**是被此刻这一格原位换掉的**(`from` 正是那片叶的活动格)→ 重开它
 *     (种类自述的 `restore`),**顶回 `from` 的位置**,标签数不变(12-31 标签整理第一期,
 *     用户「切换的时候要是正常的 navigate,而不是把所有打开的东西都放到 tab header 上」;
 *     从前这一档是插一格新的,原位换会话之后后退,标签栏就多出一格);
 *  ③ 哪儿都不在、也不是被换掉的(被关掉了)→ `'gone'`,走账那一侧跳过它。找回关掉的格是 ⌘⇧T 的事;
 *  ④ 那一种已经认不出来 / 重开失败 → `null`(这一下不作数)。
 */
async function goTo(entry: NavEntry, from: NavEntry | undefined): Promise<{ region: RegionId; leafId: string } | 'gone' | null> {
  const first = useWorkbenchStore.getState()
  const seat = seatOfRefIn(first.regions, entry.target)
  if (seat) {
    useWorkbenchStore.getState().activateTab(seat.leafId, seat.index)
    reveal(seat.region)
    return { region: seat.region, leafId: seat.leafId }
  }
  if (first.hidden.some((row) => refId(row.ref) === entry.target)) {
    first.restoreHidden(entry.target)
    const restored = seatOfRefIn(useWorkbenchStore.getState().regions, entry.target)
    if (!restored) return null
    useWorkbenchStore.getState().activateTab(restored.leafId, restored.index)
    reveal(restored.region)
    return { region: restored.region, leafId: restored.leafId }
  }
  const swapped = from !== undefined && (from.replaced === entry.target || entry.replaced === from.target)
  const now = swapped && from ? seatOfRefIn(first.regions, from.target) : null
  if (!now || !now.active) return 'gone'
  const tree = first.regions[now.region]
  const fromRef = tree ? findLeaf(tree, now.leafId)?.tabs[now.index] : undefined
  if (!fromRef) return 'gone'
  const ref = await restoreContent(entry.kind, entry.snapshot)
  if (!ref) return null
  useWorkbenchStore.getState().replaceRef(now.leafId, fromRef, ref)
  const opened = seatOfRefIn(useWorkbenchStore.getState().regions, refId(ref))
  if (!opened) return null
  reveal(opened.region)
  return { region: opened.region, leafId: opened.leafId }
}

async function step(direction: -1 | 1): Promise<NavStep | null> {
  /* 上一趟还在 `await` 里(重开一格要等种类的 `restore`)→ 这一下不作数。 */
  if (moving) return null
  const spaceId = currentSpaceId()
  const stack = useNavigateHistoryStore.getState().bySpace[spaceId]
  if (stack === undefined) return null
  let at = stack.cursor + direction
  if (at < 0 || at >= stack.entries.length) return null
  /*
   * **这一趟自己引起的变化不记**。`activateTab` / `openRef` 是同步写,订阅会在它们
   * 返回之前就跑到 `onChange` —— 那一下会被当成「用户去了一处新地方」,账上于是
   * 多出一条自己走出来的路。`moving` 是那扇闸,而且**跨 await 一直关着**(重开
   * 那一档要等 `restore`)。
   */
  moving = true
  try {
    /*
     * 重开是一种**尽力而为**:那一种自己的 `restore` 抛了 / 档案坏了,这一下就是
     * 什么都没发生(与「走到头」同一种收场),不该把一次点击变成一条未处理的拒绝。
     */
    const from = stack.entries.at(stack.cursor)
    let entry = stack.entries.at(at)
    let seat: Awaited<ReturnType<typeof goTo>> = null
    while (entry) {
      seat = await goTo(entry, from).catch(() => null)
      if (seat !== 'gone') break
      at += direction
      entry = stack.entries.at(at)
    }
    if (!seat || seat === 'gone' || !entry) return null
    /*
     * `await` 之后重读一次:那一问期间别的动作可能已经改过账(命令是 COW 的那条
     * 判例)。账换了人就不写游标 —— 宁可这一下不作数,也不拿旧账覆盖新账。
     */
    const now = useNavigateHistoryStore.getState().bySpace[spaceId]
    if (now !== stack) return null
    setStack(spaceId, { entries: stack.entries, cursor: at, ...(stack.origin === true ? { origin: true as const } : {}) })
    lastLeaves = snapshotLeaves(useWorkbenchStore.getState().regions)
    return { target: entry.target, region: seat.region, leafId: seat.leafId }
  } finally {
    moving = false
  }
}

/**
 * **把一格坐在别处的内容切到眼前**(12-31,「全部标签」面板点一行):点亮它所在那片叶的那一格,
 * 再让那个区域露脸(架子收着就展开、浮窗压着就提上来)。露脸是形态机的事,由 `startNavigateHistory`
 * 递进来的那只 `reveal` 做 —— 这里与走账用同一只,不另起一条路。
 */
export function showTabAt(seat: { region: RegionId; leafId: string; index: number }): void {
  const st = useWorkbenchStore.getState()
  st.activateTab(seat.leafId, seat.index)
  st.setFocusLeaf(seat.leafId)
  reveal(seat.region)
}

/** 后退一格。`null` = 没有可去的地方。 */
export async function navigateBack(): Promise<NavStep | null> {
  return step(-1)
}

/** 前进一格。`null` = 没有可去的地方。 */
export async function navigateForward(): Promise<NavStep | null> {
  return step(1)
}

/* ── 接线 ────────────────────────────────────────────────────────────────── */

/**
 * **哪一次算导航 = 某一片叶的活动格换了人**(2026-12-02)。
 *
 * 不再读「焦点叶当前是哪一格」:焦点搬家(点架子 / 点浮窗 / 点面板)不碰任何一片
 * 叶的活动格,因而不会记账;反过来,中央、架子、浮窗里任何一片叶切 tab / 换会话 /
 * 新开一格,都会在这里被看见。用户问的「其他窗口的 tab 没有追踪吗」就落在这句上。
 *
 * 三种变化:
 *  · **活动格换了、格数没少** → 导航,压一条;
 *  · **活动格换了、格数少了** → 关掉的是这片叶当时露脸的那一格;
 *      只有它正好是账顶那一格时才换成新的当前,否则(关的是别的窗口)不记;
 *  · **叶整片没了** → 同上;若账顶正指着它,换到焦点叶 / 中央区的当前格。
 */
function onChange(): void {
  const state = useWorkbenchStore.getState()
  const spaceId = currentSpaceId()
  const nextLeaves = snapshotLeaves(state.regions)
  /*
   * **每一拍都把快照换成现在的**,哪怕这一拍不记:判据要靠「上一拍的样子」比
   * 格数,拿一份三拍以前的叶子去比,关掉一格之后的下一拍就会判错。
   */
  if (lastSpaceId !== spaceId) {
    /* 换空间不是一次导航(判据④):那一头由 `subscribeCurrentSpace` 垫起点。 */
    lastSpaceId = spaceId
    lastLeaves = nextLeaves
    return
  }
  const previousLeaves = lastLeaves
  lastLeaves = nextLeaves
  if (moving) return

  const changed: { prev: LeafMark | null; next: LeafMark | null }[] = []
  for (const [leafId, mark] of nextLeaves) {
    const prev = previousLeaves.get(leafId)
    if (!prev) changed.push({ prev: null, next: mark })
    else if ((prev.ref ? refId(prev.ref) : '') !== (mark.ref ? refId(mark.ref) : '')) changed.push({ prev, next: mark })
  }
  for (const [leafId, prev] of previousLeaves) {
    if (!nextLeaves.has(leafId)) changed.push({ prev, next: null })
  }
  if (changed.length === 0) return

  const tracked = cursorTarget(spaceId)
  for (const { prev, next } of changed) {
    /* 新叶 / 活动格变了:这一格是这次变化之后的「当前」。叶没了就落回焦点叶 / 中央区。 */
    const nextMark = next ?? (() => {
      const fallback = currentOf()
      return fallback && fallback.ref
        ? { region: fallback.region, leafId: fallback.leafId, ref: fallback.ref, index: fallback.index, tabs: fallback.leafTabs }
        : null
    })()
    if (!nextMark?.ref) {
      /* 唯一那格被关掉、又没有可落的地方:账顶那一格离开账本。 */
      if (prev?.ref && refId(prev.ref) === tracked) {
        const stack = useNavigateHistoryStore.getState().bySpace[spaceId]
        if (stack) setStack(spaceId, { entries: stack.entries.slice(0, -1), cursor: Math.max(-1, stack.cursor - 1), ...(stack.origin === true ? { origin: true as const } : {}) })
      }
      continue
    }
    /*
     * **「关掉」= 那一格不再开着**,不是「格数少了」一句话。拖一格到别的窗口
     * 也会让源叶少一格,但它的 target 还在另一片叶上开着 —— 那是搬家,不是关;
     * 新叶那一条会照常记它。
     */
    const previousStillOpen = prev?.ref ? openIn(state.regions, state.hidden, refId(prev.ref)) : false
    /*
     * **拖走一格不是关、也不是导航到邻居**(2026-12-02)。源叶少了一格、但那格的
     * target 已经在另一片叶上开着 —— 记账由新叶那一条负责(同一个 target 会被
     * `push` 的「同一个 target 恒等」挡掉),这里对源叶的邻格一个字都不记。
     */
    const movedOut = prev !== null && previousStillOpen && (next === null || nextMark.tabs.length < prev.tabs.length)
    if (movedOut) continue
    const closed = prev !== null
      && !previousStillOpen
      && (next === null || nextMark.tabs.length < prev.tabs.length)
    const isTracked = prev?.ref != null && refId(prev.ref) === tracked
    /*
     * 关掉的是**别的窗口**的那一格 → 不是导航,一个字不记。焦点跟着退到邻居
     * 是那扇窗自己的事,不该把全局后退账指过去。
     */
    if (closed && !isTracked) continue
    push(currentOfMark(nextMark), prev ? currentOfMark(prev) : null, Boolean(closed && isTracked))
  }
}

/**
 * 接上这本账。**幂等**(重复调用先把上一次退役掉)。
 *
 * `reveal` 由调用方递进来 —— 让一个区域露脸是**形态机**的事(`stage`),而
 * `workbench` 不认识 `stage`(那会造一条 `stage → workbench → stage` 的环;
 * 先例:`stage/open-item` 在另一侧)。与 `startShellResources` 的注入同一条。
 *
 * 由 `main.tsx` 排在 `startWorkbench()` / `startFocusLeafMemory()` **之后**调一次:
 * 起点要读一棵播过种、焦点已经铺回去的树。
 */
export function startNavigateHistory(options: { reveal: (region: RegionId) => void }): () => void {
  stopNavigateHistory()
  reveal = options.reveal
  lastSpaceId = currentSpaceId()
  lastLeaves = snapshotLeaves(useWorkbenchStore.getState().regions)
  seed(currentOf())
  offWorkbench = useWorkbenchStore.subscribe(onChange)
  offSpace = subscribeCurrentSpace(() => {
    lastSpaceId = currentSpaceId()
    lastLeaves = snapshotLeaves(useWorkbenchStore.getState().regions)
    seed(currentOf())
  })
  return stopNavigateHistory
}

export function stopNavigateHistory(): void {
  offWorkbench?.()
  offWorkbench = null
  offSpace?.()
  offSpace = null
}

/** 只给测试与「整台壳重置」:把账清空(订阅不动)。 */
export function resetNavigateHistory(): void {
  useNavigateHistoryStore.setState({ bySpace: {} })
  lastSpaceId = currentSpaceId()
  lastLeaves = snapshotLeaves(useWorkbenchStore.getState().regions)
}

/* ── 组件侧:两颗钮翻不翻面 ─────────────────────────────────────────────── */

function canStep(stack: NavStack | undefined, direction: -1 | 1): boolean {
  if (!stack) return false
  const at = stack.cursor + direction
  return at >= 0 && at < stack.entries.length
}

function useCanStep(direction: -1 | 1): boolean {
  const spaceId = useCurrentSpaceId()
  const stack = useNavigateHistoryStore((st) => st.bySpace[spaceId])
  return canStep(stack, direction)
}

export function useCanBack(): boolean {
  return useCanStep(-1)
}

/** 组件外的那一口(桥要把「能不能退」报给后端);组件里用上面那两个 hook。 */
export function canGoBack(): boolean {
  return canStep(useNavigateHistoryStore.getState().bySpace[currentSpaceId()], -1)
}

export function canGoForward(): boolean {
  return canStep(useNavigateHistoryStore.getState().bySpace[currentSpaceId()], 1)
}

export function useCanForward(): boolean {
  return useCanStep(1)
}

/** 只给测试:看账(节点数组),不碰任何 store。 */
export function historyOf(spaceId: string = currentSpaceId()): readonly string[] {
  const stack = useNavigateHistoryStore.getState().bySpace[spaceId]
  return stack ? stack.entries.map((entry) => entry.target) : []
}

/** 只给测试:此刻站第几格。 */
export function cursorOf(spaceId: string = currentSpaceId()): number {
  return useNavigateHistoryStore.getState().bySpace[spaceId]?.cursor ?? -1
}

/*
 * 订阅的寿命 = 这个模块实例,配一段 HMR 退役(HMR 之后快照与新订阅必须
 * 一起重来,否则第二份订阅会拿旧快照判「变没变」)。
 */
if (import.meta.hot) import.meta.hot.dispose(stopNavigateHistory)
