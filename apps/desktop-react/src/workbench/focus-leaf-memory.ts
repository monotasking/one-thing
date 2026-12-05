import { useWorkbenchStore } from './store'
import { findLeaf } from './tree'

/**
 * **「刚才在哪一片叶」记在这扇窗里**(2026-11-27 用户报障:热更新之后当前
 * session / tab 的位置换了)。
 *
 * ── 树本来就在盘上,丢的只有这一格 ──────────────────────────────────────
 * 拼贴台那棵树在 localStorage(`onething.workbench`),重载之后每片叶的
 * `tabs` 与 **`active`(亮着哪一格)都原样回来** —— 这一段从来不需要新机制。
 * 丢掉的是 `focusLeafId`:按 `store.ts` 那一格的判词它是**瞬态**
 * (「它是「此刻在哪」,不是「摆好的东西」」),所以 HMR / 整页 reload 之后
 * 它是 `null`,于是两件事一起变:
 *  · 顶栏那一组标签画的是**焦点叶**(`TopBarTabs` 读 `focusLeafOf(tree, focusLeafId)`),
 *    焦点缺席时落到阅读序第一片叶 —— 人看见的就是「tab 换了一组」;
 *  · 「当前会话」按 `session-ref.currentSessionOf` 的梯子 ①(焦点叶的活动格),
 *    焦点缺席时落到 ③(中央区起、阅读序第一片装着会话的叶)—— 分屏时就是
 *    「当前 session 变了」。
 *
 * ── 为什么记在 sessionStorage,而不并进 localStorage 那本账 ─────────────
 * 因为那条判词本身没有错:「此刻在哪」不是用户摆好的家具,也不该让一台**重开的**
 * 机器先从「上次在哪片叶」开场(与全屏那一格同一条:重开该先看见全貌)。
 * 所以这里只把它从「这个模块实例的寿命」延长到**这扇窗的寿命** ——
 * HMR、整页 reload 都在同一扇窗里(同一条路 `composer/drafts.ts` 走过:
 * 打到一半的字也是这么救回来的),真关窗再起是新的一扇,照旧从零开始。
 *
 * ── 认不出的 id 一律当没记过 ────────────────────────────────────────────
 * 那一格叶可能已经被关掉 / 换过工作区。`hasLeaf` 现读树问一句,答不出就
 * 什么都不做 —— 梯子照旧落阅读序第一片,与没有这一层时逐字相同。
 */

const KEY = 'onething.workbench.focus-leaf.v1'

/**
 * 宿主的 sessionStorage。**读写都包 try**:残缺的全局(有对象没方法)与
 * 私密档里抛的配额错都不该让开一次壳失败 —— 这一层丢了的后果只是「回不到
 * 上次那片叶」。
 */
function storage(): Storage | null {
  try {
    const s = (globalThis as { sessionStorage?: Storage }).sessionStorage
    return s && typeof s.getItem === 'function' && typeof s.setItem === 'function' ? s : null
  } catch {
    return null
  }
}

/** 上次在哪片叶。没有 / 坏了 = null。 */
function read(): string | null {
  try {
    const raw = storage()?.getItem(KEY)
    return raw && raw.length > 0 ? raw : null
  } catch {
    return null
  }
}

function write(leafId: string): void {
  try {
    storage()?.setItem(KEY, leafId)
  } catch {
    /* 与 storage() 同一条:存不进去只是少一次「回到上次那片叶」。 */
  }
}

/** 那片叶此刻还在树上吗(任何一棵树 —— 架子、浮窗里的也算)。 */
function hasLeaf(leafId: string): boolean {
  for (const tree of Object.values(useWorkbenchStore.getState().regions)) {
    if (findLeaf(tree, leafId)) return true
  }
  return false
}

let unsubscribe: (() => void) | null = null

/**
 * 接上这层记忆。**幂等**:重复调用先把上一次退役掉,不会攒出两条订阅。
 *
 * 两件事:
 *  · 先**铺回**上次那片叶(认不出就不铺);
 *  · 再订一格「焦点换了就记下来」。写的只可能是**非空**的 id —— 焦点短暂回到
 *    `null`(树还在换装的那一拍)不该把记忆擦成空白。
 *
 * 由 `main.tsx` 排在 `startWorkbench()` **之后**调一次(树播过种、种类表已装好)。
 */
export function startFocusLeafMemory(): () => void {
  stopFocusLeafMemory()
  const remembered = read()
  if (remembered && hasLeaf(remembered)) {
    useWorkbenchStore.setState({ focusLeafId: remembered })
  }
  let last = useWorkbenchStore.getState().focusLeafId
  unsubscribe = useWorkbenchStore.subscribe((state) => {
    const now = state.focusLeafId
    if (!now || now === last) return
    last = now
    write(now)
  })
  return stopFocusLeafMemory
}

export function stopFocusLeafMemory(): void {
  unsubscribe?.()
  unsubscribe = null
}

/** 只给测试与「整台壳重置」:忘掉记着的那片叶。 */
export function forgetFocusLeafMemory(): void {
  try {
    storage()?.removeItem(KEY)
  } catch {
    /* 同 write。 */
  }
}

/*
 * 订阅的寿命 = 这个模块实例,所以配一段 HMR 退役(09-01 立法),复用上面那口。
 */
if (import.meta.hot) import.meta.hot.dispose(stopFocusLeafMemory)
