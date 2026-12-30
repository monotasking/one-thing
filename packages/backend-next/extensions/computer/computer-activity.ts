import type { ComputerActivity, ComputerFrame } from '@onething/contract/computer'
import type { ComputerAction, ComputerEffect, ComputerElement, ComputerScreenshot, ComputerTarget } from './computer-driver.js'

/** 后端内存里最多留几帧;小窗口每一步只画最新那一帧,留几张只是给晚到的取帧请求一点余量。 */
export const COMPUTER_FRAME_KEEP = 6

/** 实时画面的帧另留一圈,只留最新几张:每秒 5 张,不能把每一步那几张挤掉。 */
export const COMPUTER_LIVE_FRAME_KEEP = 3

/** 输入气泡里最多显示几个字。 */
export const COMPUTER_TYPED_PREVIEW = 40

type Clock = { now(): number }

export interface ScreenPoint {
  readonly x: number
  readonly y: number
}

interface KeptFrame {
  readonly id: number
  readonly sessionId: string
  readonly app: string
  readonly shot: ComputerScreenshot
  /** 实时画面的帧(第四期);每一步那几帧为 false。 */
  readonly live: boolean
}

/** 这一步要告诉小窗口的东西;扩展的业务层只说「哪个会话、哪个 app、做了什么、按屏幕点在哪」,换算成帧上的像素在这里。 */
export interface ComputerStep {
  readonly sessionId: string
  readonly app: string
  readonly phase: ComputerActivity['phase']
  readonly text: string
  /** look 时为 null。动作的坐标已经换成屏幕点(扩展发给驱动的那一份)。 */
  readonly action: ComputerAction | null
  /** 按元素操作时的那个元素(它的 frame 是屏幕点)。 */
  readonly element: ComputerElement | null
  /** 动作之后那一帧;别的阶段沿用这个 app 最近一帧。 */
  readonly shot?: ComputerScreenshot
  readonly effect?: ComputerEffect
}

/**
 * 操控小窗口的数据源(第三期):每一步发一个 computer.activity 信号,截图按编号留在内存里供 computer.frame 取。
 * 每一步只用驱动本来就交的截图(动作之前画在上一帧上、动作之后是新的一帧),不另截、不落盘、不交给模型。
 *
 * 第四期加实时画面:操控画面开着时 ComputerLiveView 每秒约截 5 帧(keepLive),另放一圈;每一步照旧带它那一帧的几何
 * (geometry:原点与每像素点数),桌面在实时帧上画鼠标时按两帧的几何换算,窗口挪了、缩放了也对得上。
 *
 * 坐标:驱动交的元素框与扩展发出的坐标都是屏幕点;一帧截图知道自己的原点(窗口左上角,屏幕点)和「一个像素几个点」,
 * 所以帧上的像素 = (屏幕点 − 原点) ÷ 每像素点数。桌面只管把截图铺开、按同一个比例摆鼠标。
 */
export class ComputerActivityFeed {
  private readonly frames = new Map<number, KeptFrame>()
  private readonly liveFrames = new Map<number, KeptFrame>()
  private readonly latest = new Map<string, number>()
  private frameSeq = 0
  private activitySeq = 0
  private last: ComputerActivity | null = null

  constructor(private readonly deps: { readonly clock: Clock; emit(activity: ComputerActivity): void; readonly keep?: number; readonly liveKeep?: number }) {}

  step(step: ComputerStep): ComputerActivity {
    const key = keyOf(step.sessionId, step.app)
    const frameId = step.shot === undefined ? this.latest.get(key) ?? null : this.keep(step.sessionId, step.app, step.shot)
    const frame = frameId === null ? undefined : this.frames.get(frameId)
    const shot = frame?.shot ?? null
    const geometry = geometryOf(step.action, step.element)
    this.activitySeq += 1
    const activity: ComputerActivity = {
      seq: this.activitySeq,
      sessionId: step.sessionId,
      app: step.app,
      phase: step.phase,
      action: step.action?.kind ?? null,
      text: step.text,
      frame: frame === undefined ? null : frame.id,
      size: shot === null ? null : { width: shot.width, height: shot.height },
      geometry: shot === null ? null : { origin: { x: shot.origin.x, y: shot.origin.y }, pointsPerPixel: shot.pointsPerPixel },
      covers: shot?.covers?.map((box) => ({ x: box.x, y: box.y, width: box.width, height: box.height })) ?? [],
      point: shot === null || geometry.point === null ? null : toPixels(shot, geometry.point),
      box: shot === null || step.element?.frame === undefined ? null : boxOf(shot, step.element.frame),
      to: shot === null || geometry.to === null ? null : toPixels(shot, geometry.to),
      button: step.action?.kind === 'click' ? step.action.button : null,
      count: step.action?.kind === 'click' ? step.action.count : null,
      typed: step.action?.kind === 'type' ? step.action.text.slice(0, COMPUTER_TYPED_PREVIEW) : null,
      keys: step.action?.kind === 'key' ? step.action.keys : null,
      direction: step.action?.kind === 'scroll' ? step.action.direction : null,
      effect: step.effect?.kind ?? null,
      at: this.deps.clock.now(),
    }
    this.last = activity
    this.deps.emit(activity)
    return activity
  }

  frame(id: number): ComputerFrame | null {
    const kept = this.frames.get(id) ?? this.liveFrames.get(id)
    if (kept === undefined) return null
    return {
      id: kept.id,
      sessionId: kept.sessionId,
      app: kept.app,
      mime: kept.shot.mime,
      data: Buffer.from(kept.shot.bytes).toString('base64'),
      width: kept.shot.width,
      height: kept.shot.height,
      origin: { x: kept.shot.origin.x, y: kept.shot.origin.y },
      pointsPerPixel: kept.shot.pointsPerPixel,
      live: kept.live,
    }
  }

  /**
   * 留一帧实时画面(第四期),答它的编号。另放一圈、只留最新几张;不改「这个 app 最近一帧」,
   * 所以下一步的 before 仍画在动作那一帧上(它的坐标就是按那一帧算的),实时画面只是在两步之间把画面刷新。
   */
  keepLive(sessionId: string, app: string, shot: ComputerScreenshot): number {
    this.frameSeq += 1
    const id = this.frameSeq
    this.liveFrames.set(id, { id, sessionId, app, shot, live: true })
    const limit = this.deps.liveKeep ?? COMPUTER_LIVE_FRAME_KEEP
    for (const old of [...this.liveFrames.keys()]) {
      if (this.liveFrames.size <= limit) break
      this.liveFrames.delete(old)
    }
    return id
  }

  /** 最近那一步;小窗口刚打开或重连时用它对齐。 */
  lastActivity(): ComputerActivity | null {
    return this.last
  }

  private keep(sessionId: string, app: string, shot: ComputerScreenshot): number {
    this.frameSeq += 1
    const id = this.frameSeq
    this.frames.set(id, { id, sessionId, app, shot, live: false })
    this.latest.set(keyOf(sessionId, app), id)
    const limit = this.deps.keep ?? COMPUTER_FRAME_KEEP
    for (const old of [...this.frames.keys()]) {
      if (this.frames.size <= limit) break
      this.frames.delete(old)
      for (const [latestKey, latestId] of this.latest) if (latestId === old) this.latest.delete(latestKey)
    }
    return id
  }
}

/** 这一步的作用点与拖拽终点(屏幕点)。输入、按键没有作用点。 */
export function geometryOf(action: ComputerAction | null, element: ComputerElement | null): { readonly point: ScreenPoint | null; readonly to: ScreenPoint | null } {
  if (action === null) return { point: null, to: null }
  const at = (target: ComputerTarget): ScreenPoint | null => ('element' in target ? centerOf(element) : { x: target.x, y: target.y })
  switch (action.kind) {
    case 'click':
    case 'scroll': return { point: at(action.target), to: null }
    case 'drag': return { point: at(action.from), to: 'element' in action.to ? null : { x: action.to.x, y: action.to.y } }
    case 'set_value':
    case 'secondary_action':
    case 'select_text': return { point: centerOf(element), to: null }
    case 'type':
    case 'key': return { point: null, to: null }
  }
}

export function toPixels(shot: Pick<ComputerScreenshot, 'origin' | 'pointsPerPixel'>, point: ScreenPoint): ScreenPoint {
  return { x: round((point.x - shot.origin.x) / shot.pointsPerPixel), y: round((point.y - shot.origin.y) / shot.pointsPerPixel) }
}

function boxOf(shot: ComputerScreenshot, frame: NonNullable<ComputerElement['frame']>): ComputerActivity['box'] {
  const corner = toPixels(shot, { x: frame.x, y: frame.y })
  return { x: corner.x, y: corner.y, width: round(frame.width / shot.pointsPerPixel), height: round(frame.height / shot.pointsPerPixel) }
}

function centerOf(element: ComputerElement | null): ScreenPoint | null {
  const frame = element?.frame
  if (frame === undefined) return null
  return { x: frame.x + frame.width / 2, y: frame.y + frame.height / 2 }
}

function round(value: number): number {
  return Math.round(value * 10) / 10
}

function keyOf(sessionId: string, app: string): string {
  return `${sessionId}\u0000${app.toLowerCase()}`
}
