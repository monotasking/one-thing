import { cloneElement, useCallback, useEffect, useId, useRef, useState } from 'react'
import type { FocusEvent, MouseEvent, ReactElement, ReactNode, Ref } from 'react'
import { TOOLTIP_DELAY_MS } from '../components/motion'
import { focusTree } from '../focus/registry'
import { readsInFull } from './reads-in-full'
import { TooltipTag } from './TooltipTag'
import type { TagSide } from './tooltip-tag'

/**
 * 它不认识业务:content 是调用方经 i18n 给的字符串。
 * 不做「给禁用元素包一层代理」那套 —— 禁用元素本来就不该只靠 tooltip 说话。
 *
 * ── 键盘表(A11y 线 · A2)───────────────────────────────────────────────
 *   聚焦锚点(Tab 走到它)   与 hover 同一条路,同样延迟后出现
 *   Esc                    当场消失,**不关**锚点所在的任何浮层,也**不认领**
 *                          这一下(APG:tooltip 的 Esc 只消 tooltip)——
 *                          09-02 R1 起走响应链的瞬态口,见下面那段
 * 语义:提示体 role=tooltip,出现期间锚点带 aria-describedby 指着它 ——
 * 「这个控件还有一句补充说明」得说得出口,光画在屏幕上不算。
 * 它自己**永不进 Tab 序**:提示不是控件。
 * ──────────────────────────────────────────────────────────────────────
 */
interface TooltipProps {
  /** 提示文字。走 i18n,组件里不落字面。 */
  content: ReactNode
  side?: TagSide
  follow?: boolean
  children: ReactElement<Record<string, unknown>>
}

/**
 * 把两个同名回调串起来:**先跑孩子自己的,再跑我们的**。
 * cloneElement 注入同名 prop 会**静默覆盖**孩子原有的那一个(这个模式的经典缺陷):
 * 一颗本来就有 onMouseEnter 的按钮包进 Tooltip,它自己那一手就再也不响了,
 * 而且不报错、不警告 —— 只能靠人肉发现。ref 同理,所以下面还有一个 composeRef。
 */
function chain<E>(theirs: unknown, ours: (e: E) => void): (e: E) => void {
  return (e: E) => {
    if (typeof theirs === 'function') (theirs as (ev: E) => void)(e)
    ours(e)
  }
}

/** 一个节点交给多个 ref。孩子自带 ref 时两个都要接到,不能只留我们这一个。 */
function composeRef<T>(...refs: (Ref<T> | undefined)[]): (node: T | null) => void {
  return (node: T | null) => {
    for (const r of refs) {
      if (typeof r === 'function') r(node)
      else if (r) (r as { current: T | null }).current = node
    }
  }
}

export function Tooltip({ content, side, follow, children }: TooltipProps) {
  const anchor = useRef<HTMLElement | null>(null)
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const pressed = useRef(false)
  const restingAt = useRef({ x: 0, y: 0 })
  const [shown, setShown] = useState(false)
  const tipId = useId()

  const hide = useCallback(() => {
    if (timer.current) clearTimeout(timer.current)
    timer.current = null
    setShown(false)
  }, [])

  const show = useCallback(() => {
    if (pressed.current) return
    if (timer.current) clearTimeout(timer.current)
    timer.current = setTimeout(() => {
      timer.current = null
      if (!anchor.current) return
      if (typeof content === 'string' && readsInFull(content, anchor.current)) return
      setShown(true)
    }, TOOLTIP_DELAY_MS)
  }, [content])

  const enter = useCallback(
    (event: MouseEvent) => {
      restingAt.current = { x: event.clientX, y: event.clientY }
      show()
    },
    [show],
  )

  const move = useCallback(
    (event: MouseEvent) => {
      const { x, y } = restingAt.current
      if (event.clientX === x && event.clientY === y) return
      restingAt.current = { x: event.clientX, y: event.clientY }
      if (timer.current) show()
    },
    [show],
  )

  const press = useCallback(() => {
    pressed.current = true
    hide()
  }, [hide])

  const leave = useCallback(() => {
    pressed.current = false
    hide()
  }, [hide])

  useEffect(() => hide, [hide])

  /*
   * ── 聚焦只在**键盘会话**里出提示(待办 B 形 U3 真机挖出来的)────────────────
   * 从前任何一次 focus 都出提示,于是「点 Dock 瓦开一扇窗 → 树把焦点送进窗里第一颗钮」
   * 这种**程序置焦**也会在鼠标用户眼前弹出一条提示(那颗钮连焦点环都没亮,环的判据是
   * `:focus-visible`)。APG 的 tooltip 模式说的是「悬停或**键盘**聚焦」—— 判据就用浏览器
   * 自己那一格 `:focus-visible`,与焦点环同一个事实,不另起一套「是不是键盘」的猜法。
   * 认不出这个伪类的环境(`matches` 抛错)照旧出,行为与改前逐字相同。
   */
  const showOnKeyboardFocus = useCallback(
    (event: FocusEvent) => {
      if (focusIsKeyboardish(event.currentTarget as Element | null)) show()
    },
    [show],
  )

  /*
   * ── Esc 消提示:走响应链的**瞬态口**,不是一个作用域(09-02 R1)────────────
   *
   * 收编时的二选一,选的是 (b)。理由是这件组件**没有一个包着触发元素的根**:
   * 它用 `cloneElement` 把手接在消费方自己那颗按钮上,提示体则 portal 到 body。
   * 做成 `float` 作用域的话根只能铺在**锚点**上(提示体是 portal 出去的一小块,
   * 铺在它身上等于「提示自己是一块能接键盘的面」,而它连焦点都不占),于是
   * 「焦点在那颗按钮上」就会等于「tooltip 是第一响应者」—— 那是假的,而且这台上
   * 每一颗图标钮都包着 Tooltip,假的第一响应者会遍地都是。
   *
   * 所以它登记的是 `focusTree.registerTransient(onEscape)`:仍然住在 `src/focus/`、
   * 仍然只有那一个 window 监听,派发器在问活动路径**之前**先问这张表。
   * 只在提示**已经出现**时登记(不挂着不该属于自己的键),并且**答 false** ——
   * 消掉提示之后这一下 Esc 该继续传给谁就传给谁(APG 明说 tooltip 的 Esc
   * 不该拦别人,从前那条监听不 preventDefault 也不 stopPropagation,同一个意思)。
   */
  useEffect(() => {
    if (!shown) return
    return focusTree.registerTransient(() => {
      hide()
      return false
    })
  }, [shown, hide])

  const childProps = children.props
  const child = cloneElement(children, {
    ref: composeRef<HTMLElement>(childProps.ref as Ref<HTMLElement> | undefined, anchor),
    onMouseEnter: chain(childProps.onMouseEnter, enter),
    onMouseMove: chain(childProps.onMouseMove, move),
    onMouseLeave: chain(childProps.onMouseLeave, leave),
    onPointerDown: chain(childProps.onPointerDown, press),
    onFocus: chain(childProps.onFocus, showOnKeyboardFocus),
    onBlur: chain(childProps.onBlur, hide),
    // 只在提示在场时指过去 —— 指一个还没渲染出来的 id 是一条断掉的引用。
    'aria-describedby': shown ? tipId : undefined,
  })

  return (
    <>
      {child}
      {shown && (
        <TooltipTag id={tipId} anchor={anchor} content={content} prefer={side} follow={follow} />
      )}
    </>
  )
}

function focusIsKeyboardish(element: Element | null): boolean {
  if (!element) return true
  try {
    return element.matches(':focus-visible')
  } catch {
    return true
  }
}
