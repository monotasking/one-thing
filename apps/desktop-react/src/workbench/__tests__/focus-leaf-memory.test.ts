import { beforeEach, describe, expect, it } from 'vitest'
import { useWorkbenchStore } from '../store'
import { CENTER_REGION } from '../regions'
import type { PaneNode } from '../tree'
import {
  forgetFocusLeafMemory,
  startFocusLeafMemory,
  stopFocusLeafMemory,
} from '../focus-leaf-memory'

/**
 * **「刚才在哪一片叶」记在这扇窗里**(2026-11-27 用户报障:热更新之后当前
 * session / tab 的位置换了)。
 *
 * 树本来就在 localStorage 里(tabs 与活动格都回得来,见 `persist-v6` /
 * `hydration-kinds`),丢的只有 `focusLeafId` 那格瞬态;这一层用
 * `sessionStorage` 把它延长到「这扇窗」。判词整段在 `focus-leaf-memory.ts`。
 *
 * 四件事:
 *  · 焦点换了就记下来(两侧分屏里换一片叶 = 顶栏那组标签跟着换,所以这格必须活过重载);
 *  · 重载(重新接上一次 = 新一任模块)之后铺回上次那片叶;
 *  · 记着的那片叶已经不在树上 → 当没记过(梯子照旧落阅读序第一片);
 *  · 退役之后不再写。
 */

/** 中央区两侧分屏:左 `L-a`、右 `L-b`。 */
const split = (): PaneNode => ({
  kind: 'split',
  id: 'S-1',
  dir: 'row',
  ratio: 50,
  a: { kind: 'leaf', id: 'L-a', tabs: [{ kind: 'session', key: 'a' }], active: 0 },
  b: { kind: 'leaf', id: 'L-b', tabs: [{ kind: 'session', key: 'b' }], active: 0 },
})

beforeEach(() => {
  stopFocusLeafMemory()
  forgetFocusLeafMemory()
  useWorkbenchStore.setState({ regions: { [CENTER_REGION]: split() }, focusLeafId: null })
})

describe('焦点叶记忆:换一片叶就记一笔', () => {
  it('焦点换到右叶 → 记的是它', () => {
    startFocusLeafMemory()
    useWorkbenchStore.getState().setFocusLeaf('L-b')
    expect(sessionStorage.getItem('onething.workbench.focus-leaf.v1')).toBe('L-b')
    stopFocusLeafMemory()
  })

  /**
   * 焦点短暂回到 `null`(树换装那一拍)不许把记忆擦成空白 —— 擦掉之后下一次
   * 「恢复」就无从恢复,而人什么都没做。
   */
  it('焦点短暂回 null 不擦掉记着的那一格', () => {
    startFocusLeafMemory()
    useWorkbenchStore.getState().setFocusLeaf('L-b')
    useWorkbenchStore.setState({ focusLeafId: null })
    expect(sessionStorage.getItem('onething.workbench.focus-leaf.v1')).toBe('L-b')
    stopFocusLeafMemory()
  })

  it('退役之后不再写', () => {
    startFocusLeafMemory()
    stopFocusLeafMemory()
    useWorkbenchStore.getState().setFocusLeaf('L-b')
    expect(sessionStorage.getItem('onething.workbench.focus-leaf.v1')).toBeNull()
  })
})

describe('焦点叶记忆:重载之后铺回来', () => {
  /**
   * 「重载」在这里是**再接一次**:模块实例换了、盘上那格还在,正是整页 reload
   * 之后 `main.tsx` 又调一次这句时的现场。
   */
  it('上次在右叶 → 重载之后焦点还在右叶(当前 session 跟着它)', () => {
    startFocusLeafMemory()
    useWorkbenchStore.getState().setFocusLeaf('L-b')
    // 整页 reload:模块级那格没了,树照旧从 localStorage 水合(这里直接摆回去)。
    stopFocusLeafMemory()
    useWorkbenchStore.setState({ focusLeafId: null })

    startFocusLeafMemory()
    expect(useWorkbenchStore.getState().focusLeafId).toBe('L-b')
    stopFocusLeafMemory()
  })

  /**
   * 记着的那一片已经不在了(关掉了 / 换过工作区)→ 什么都不铺。
   * **反证**:把 `hasLeaf` 那一句去掉 → 焦点被写进一个不存在的 id,
   * `focusLeafOf` 回落到第一片叶都救不回「这一格是假的」这件事。
   */
  it('记着的那片叶不在树上 → 当没记过', () => {
    sessionStorage.setItem('onething.workbench.focus-leaf.v1', 'L-gone')
    startFocusLeafMemory()
    expect(useWorkbenchStore.getState().focusLeafId).toBeNull()
    stopFocusLeafMemory()
  })
})
