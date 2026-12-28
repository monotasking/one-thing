import { computerActivitySchema, type ComputerActivity } from '@onething/contract/computer'
import type { ComputerScreenPointer } from '@shared/contracts/client-action'
import { markOf, toScreen, type Point } from '../../computer-mini/mini-geometry'
import type { NextStream } from './next-stream'

/** 气泡里最多几个字(主进程那边也按这个数校验)。 */
export const SCREEN_POINTER_TEXT_LIMIT = 60

/**
 * 这一步在真屏幕上把 onething 的鼠标画在哪、画什么(电脑操控第四期)。坐标按这一步那一帧的几何换成屏幕点;
 * 没有作用点的(输入、按键)留在上一个位置;没有几何(旧后端)或从没有过位置时答 null,不画。
 * `last` 是上一次画的那一点(屏幕点)与 app。
 */
export function screenPointerOf(activity: ComputerActivity, last: { readonly app: string; readonly point: Point } | null): ComputerScreenPointer | null {
  const geometry = activity.geometry
  const here = activity.point !== null && geometry !== null ? toScreen(geometry, activity.point) : last !== null && last.app.toLowerCase() === activity.app.toLowerCase() ? last.point : null
  if (here === null) return null
  const mark = markOf(activity)
  const base = { x: here.x, y: here.y, text: null, to: null, direction: null, asking: activity.phase === 'asking' } as const
  switch (mark?.kind) {
    case 'ripple':
      return { ...base, mark: mark.secondary ? 'secondary' : mark.rings === 2 ? 'double' : 'click' }
    case 'bubble':
      return { ...base, mark: 'bubble', text: mark.text.slice(0, SCREEN_POINTER_TEXT_LIMIT) }
    case 'arrow':
      return { ...base, mark: 'scroll', direction: mark.direction }
    case 'trail':
      return geometry === null ? { ...base, mark: 'none' } : { ...base, mark: 'drag', to: toScreen(geometry, mark.to) }
    default:
      return { ...base, mark: 'none' }
  }
}

export interface ScreenPointerFeedDeps {
  readonly stream: () => Pick<NextStream, 'onSignal'>
  /** 交给主进程画(client action computerPointer);`null` 收起。 */
  readonly send: (pointer: ComputerScreenPointer | null) => void
}

/**
 * 真屏幕上那只鼠标的数据(设置 computer.screenCursor 开着、有会话占着电脑时才开):跟着信号 computer.activity,
 * 每一步算一次画在哪,交给主进程;晚到的旧信号丢掉。关掉(没人占着了、设置关了)时说一声收起。
 */
/** 这一点(屏幕点)是不是落在挡着被操控窗口的别的窗口上:那时窗口在后面,画出来就落在别的 app 上了。 */
export function pointCovered(activity: Pick<ComputerActivity, 'covers'>, point: Point): boolean {
  return activity.covers.some((box) => point.x >= box.x && point.x <= box.x + box.width && point.y >= box.y && point.y <= box.y + box.height)
}

export class ScreenPointerFeed {
  #off: (() => void) | null = null
  #seq = 0
  #last: { readonly app: string; readonly point: Point } | null = null

  constructor(private readonly deps: ScreenPointerFeedDeps) {}

  start(): void {
    if (this.#off !== null) return
    this.#off = this.deps.stream().onSignal('computer.activity', (payload) => {
      const parsed = computerActivitySchema.safeParse(payload)
      if (parsed.success) this.see(parsed.data)
    })
  }

  see(activity: ComputerActivity): void {
    if (activity.seq <= this.#seq) return
    this.#seq = activity.seq
    const pointer = screenPointerOf(activity, this.#last)
    if (pointer === null) return
    this.#last = { app: activity.app, point: { x: pointer.x, y: pointer.y } }
    // 被操控的窗口在别的窗口后面、作用点被挡着:收起,不把鼠标画到挡着它的那个 app 上(12-28 用户实测)。
    this.deps.send(pointCovered(activity, pointer) ? null : pointer)
  }

  close(): void {
    if (this.#off === null) return
    this.#off()
    this.#off = null
    this.#last = null
    this.deps.send(null)
  }
}
