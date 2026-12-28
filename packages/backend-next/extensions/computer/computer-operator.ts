import type { ExtensionApi, ToolQuestion } from '@onething/backend-next/extension'
import type { ComputerActivityFeed, ComputerStep } from './computer-activity.js'
import { appRuleOf, appVerdictOf, type ComputerAppRule } from './computer-apps.js'
import type { ComputerAction, ComputerAppInfo, ComputerAppState, ComputerCallFacts, ComputerDriver, ComputerElement, ComputerLookOptions, ComputerScreenshot, ComputerTarget } from './computer-driver.js'
import { dialogOf, ElementMemory, elementsFromText, renderElements, StaleElementError, untrustedText } from './computer-elements.js'
import type { ComputerGrantLevel, ComputerGrants } from './computer-grants.js'
import type { ComputerLease } from './computer-lease.js'
import { judgeSensitive } from './computer-sensitive.js'
import type { ComputerSettings } from './computer-settings.js'

/** 三档效果:看、动、敏感。敏感那一档 YOLO 下也问。 */
export const COMPUTER_VIEW_EFFECT = 'computer_view'
export const COMPUTER_ACT_EFFECT = 'computer_act'
export const COMPUTER_CONSEQUENTIAL_EFFECT = 'computer_consequential'

/** 截图长边上限:ModelInfo 还没有这一格,先取各家都收的 1568。 */
export const COMPUTER_SCREENSHOT_LONG_EDGE = 1568

/** 元素少于这么多,说明这个 app 的无障碍信息不全,look 缺省带截图。 */
export const SPARSE_ELEMENTS = 5

export class ComputerRefusedError extends Error {
  override readonly name = 'ComputerRefusedError'
}

/** 发起这次操作的那一方:扩展的命令或工具把自己的上下文翻成它。 */
export interface ComputerCaller {
  readonly sessionId: string
  readonly signal: AbortSignal
  /** 会话来自微信这类远程渠道:不给「以后不再问」。 */
  readonly remote: boolean
  ask(question: ToolQuestion): Promise<void>
}

export interface ComputerOutcome {
  readonly text: string
  /** 交给模型的截图;模型没要、元素也不稀时为 null。 */
  readonly screenshot: ComputerScreenshot | null
  /** 这一步之后的最新截图,只画在桌面的工具卡上、不交给模型;驱动没交截图时为 null。 */
  readonly frame: ComputerScreenshot | null
}

export interface ComputerOperatorDeps {
  driver(): Promise<ComputerDriver>
  settings(): ComputerSettings
  readonly grants: ComputerGrants
  readonly lease: ComputerLease
  readonly memory: ElementMemory
  readonly log: ExtensionApi['log']
  /** 此刻有没有授权卡在等人答(任何会话)。操控 onething 自己时,有卡在等就不动手。 */
  asksWaiting(): boolean
  say(key: string, values?: Readonly<Record<string, string | number>>): string
  /** 操控小窗口的数据源(第三期);不给就不发 computer.activity。 */
  readonly activity?: Pick<ComputerActivityFeed, 'step'>
}

/** 一次授权询问时,小窗口要画的那一步。 */
interface PendingStep {
  readonly text: string
  readonly action: ComputerAction | null
  readonly element: ComputerElement | null
}

interface LookGeometry {
  readonly screenshot: ComputerScreenshot | null
}

/**
 * 电脑操控的业务:分级表拦、按 app 授权、敏感动作照问、租约锁、序号与坐标、渲染结果。
 * 不认识模型面是命令还是工具,也不认识是哪家驱动。
 */
export class ComputerOperator {
  private readonly geometry = new Map<string, LookGeometry>()
  private readonly focused = new Map<string, ComputerElement>()

  constructor(private readonly deps: ComputerOperatorDeps) {}

  async listApps(caller: ComputerCaller): Promise<ComputerOutcome> {
    const driver = await this.deps.driver()
    const apps = await driver.listApps(this.facts(caller, '', true))
    return { text: renderApps(apps), screenshot: null, frame: null }
  }

  async look(caller: ComputerCaller, app: string, wantScreenshot: boolean | undefined): Promise<ComputerOutcome> {
    const rule = appRuleOf(app)
    this.refuseIfBarred(app, rule)
    const driver = await this.deps.driver()
    this.deps.lease.take(caller.sessionId, app)
    const looking: PendingStep = { text: `查看 ${app}`, action: null, element: null }
    await this.permit(caller, app, rule, 'view', looking)
    const state = await this.watched(caller, app, looking, () => driver.look(this.facts(caller, app, true), lookOptions()))
    this.step(caller, app, 'look', looking, { ...(state.screenshot === undefined ? {} : { shot: state.screenshot }) })
    return this.outcome(caller, app, state, wantScreenshot, null)
  }

  async act(caller: ComputerCaller, app: string, action: ComputerAction, options: { readonly consequential?: boolean; readonly wantScreenshot?: boolean } = {}): Promise<ComputerOutcome> {
    const rule = appRuleOf(app)
    this.refuseIfBarred(app, rule)
    this.refuseByClass(app, rule, action)
    this.refuseSelfWhileAsking(app, rule)
    const driver = await this.deps.driver()
    if (driver.canAct === false) throw new ComputerRefusedError(this.deps.say('cannot-act', { app }))
    this.deps.lease.take(caller.sessionId, app)
    const element = this.elementOf(caller.sessionId, app, action)
    if (element?.secure === true && (action.kind === 'set_value' || action.kind === 'type')) throw new ComputerRefusedError(this.deps.say('secure-field', { app }))
    if (action.kind === 'type' && this.focused.get(keyOf(caller.sessionId, app))?.secure === true) throw new ComputerRefusedError(this.deps.say('secure-field', { app }))
    const resolved = this.toScreenPoints(caller.sessionId, app, action)
    const doing: PendingStep = { text: describe(action, element), action: resolved, element }
    await this.permit(caller, app, rule, 'act', doing)
    const verdict = judgeSensitive({ action, rule, element, modelAsked: options.consequential === true })
    if (verdict.sensitive) {
      await this.asking(caller, app, doing, () => caller.ask({ kind: COMPUTER_CONSEQUENTIAL_EFFECT, title: `在 ${app} 里${doing.text}(${verdict.why ?? '敏感动作'})`, waivable: false }))
    }
    this.deps.log.info('computer action', { sessionId: caller.sessionId, app, action: action.kind, element: element?.label.slice(0, 80) ?? null, sensitive: verdict.sensitive })
    try {
      this.refuseSelfWhileAsking(app, rule)
    } catch (err) {
      this.step(caller, app, 'refused', doing)
      throw err
    }
    const facts = this.facts(caller, app, true)
    this.step(caller, app, 'before', doing)
    const after = await this.watched(caller, app, doing, async () => await driver.act(facts, resolved, lookOptions()) ?? await driver.look(facts, lookOptions()))
    this.step(caller, app, 'after', doing, { ...(after.screenshot === undefined ? {} : { shot: after.screenshot }), ...(after.effect === undefined ? {} : { effect: after.effect }) })
    if (element !== null && (action.kind === 'click' || action.kind === 'set_value')) this.focused.set(keyOf(caller.sessionId, app), element)
    return this.outcome(caller, app, after, options.wantScreenshot, doing.text)
  }

  /** 这一轮结束或被中止:还租约,忘掉焦点;序号表留着(下一轮还能按序号接着做)。 */
  settled(sessionId: string): void {
    this.deps.lease.release(sessionId)
    for (const key of [...this.focused.keys()]) if (key.startsWith(`${sessionId}\u0000`)) this.focused.delete(key)
  }

  private refuseIfBarred(app: string, rule: ComputerAppRule): void {
    const verdict = appVerdictOf(rule, this.deps.settings().allowSystemSettings)
    if (verdict.kind === 'refused') throw new ComputerRefusedError(this.deps.say('app-refused', { app, reason: verdict.reason }))
  }

  private refuseByClass(app: string, rule: ComputerAppRule, action: ComputerAction): void {
    const verdict = appVerdictOf(rule, this.deps.settings().allowSystemSettings)
    if (verdict.kind === 'view-only') throw new ComputerRefusedError(this.deps.say('app-refused', { app, reason: verdict.reason }))
    if (verdict.kind === 'no-typing' && (action.kind === 'type' || action.kind === 'key' || action.kind === 'set_value')) throw new ComputerRefusedError(this.deps.say('app-refused', { app, reason: verdict.reason }))
  }

  /** 操控 onething 自己时,有授权卡在等就不动手:出卡前查一次,动作发出前紧挨着再查一次。 */
  private refuseSelfWhileAsking(app: string, rule: ComputerAppRule): void {
    if (rule.class === 'self' && this.deps.asksWaiting()) throw new ComputerRefusedError(this.deps.say('self-ask-waiting', { app }))
  }

  private async permit(caller: ComputerCaller, app: string, rule: ComputerAppRule, level: ComputerGrantLevel, pending: PendingStep): Promise<void> {
    const { grants } = this.deps
    if (grants.granted(caller.sessionId, app, level)) return
    const warning = rule.warning === null ? '' : `(注意:${rule.warning})`
    const title = level === 'view' ? `让模型查看 ${app}${warning}` : `让模型操作 ${app}:点击、输入、按键${warning}`
    await this.asking(caller, app, pending, () => caller.ask({
      kind: level === 'view' ? COMPUTER_VIEW_EFFECT : COMPUTER_ACT_EFFECT,
      title,
      ...(caller.remote ? {} : { always: { label: `以后不再问 ${app}`, remember: () => grants.grantAlways(app, level) } }),
    }))
    grants.grantForSession(caller.sessionId, app, level)
  }

  /** 出卡之前告诉小窗口「等你确认这一步」;没放行就再说一句「没做」。 */
  private async asking(caller: ComputerCaller, app: string, pending: PendingStep, ask: () => Promise<void>): Promise<void> {
    this.step(caller, app, 'asking', pending)
    try {
      await ask()
    } catch (err) {
      this.step(caller, app, 'refused', pending)
      throw err
    }
  }

  /** 驱动那一下出错了:小窗口画「出错」,错误照旧往上抛。 */
  private async watched<T>(caller: ComputerCaller, app: string, pending: PendingStep, run: () => Promise<T>): Promise<T> {
    try {
      return await run()
    } catch (err) {
      this.step(caller, app, 'failed', pending)
      throw err
    }
  }

  private step(caller: ComputerCaller, app: string, phase: ComputerStep['phase'], pending: PendingStep, extra: Pick<ComputerStep, 'shot' | 'effect'> = {}): void {
    const feed = this.deps.activity
    if (feed === undefined) return
    try {
      feed.step({ sessionId: caller.sessionId, app, phase, text: pending.text, action: pending.action, element: pending.element, ...extra })
    } catch (err) {
      this.deps.log.warn('computer activity step failed', { app, phase, problem: err instanceof Error ? err.message : String(err) })
    }
  }

  private elementOf(sessionId: string, app: string, action: ComputerAction): ComputerElement | null {
    const index = elementIndexOf(action)
    if (index === null || !this.deps.memory.hasStructure(sessionId, app)) return null
    try {
      return this.deps.memory.element(sessionId, app, index)
    } catch (err) {
      if (err instanceof StaleElementError) throw new ComputerRefusedError(this.deps.say('stale-element', { app, index }))
      throw err
    }
  }

  /** 坐标按模型收到的那张截图算;按驱动交回的「一像素几个点」和原点换成屏幕点。 */
  private toScreenPoints(sessionId: string, app: string, action: ComputerAction): ComputerAction {
    const shot = this.geometry.get(keyOf(sessionId, app))?.screenshot ?? null
    const convert = (target: ComputerTarget): ComputerTarget => {
      if ('element' in target) return target
      if (shot === null) throw new ComputerRefusedError(this.deps.say('no-screenshot', { app }))
      return { x: Math.round(shot.origin.x + target.x * shot.pointsPerPixel), y: Math.round(shot.origin.y + target.y * shot.pointsPerPixel) }
    }
    switch (action.kind) {
      case 'click': return { ...action, target: convert(action.target) }
      case 'scroll': return { ...action, target: convert(action.target) }
      case 'drag': return { ...action, from: convert(action.from), to: convert(action.to) }
      default: return action
    }
  }

  private outcome(caller: ComputerCaller, app: string, state: ComputerAppState, wantScreenshot: boolean | undefined, did: string | null): ComputerOutcome {
    const parsed = state.elements.length > 0 ? state.elements : elementsFromText(state.text ?? '')
    this.deps.memory.remember(caller.sessionId, app, { ...state, elements: parsed })
    const tree = state.elements.length > 0 ? renderElements(state.elements) : (state.text ?? '').trim()
    const attach = state.screenshot !== undefined && (wantScreenshot ?? parsed.length < SPARSE_ELEMENTS)
    const screenshot = attach && state.screenshot !== undefined ? state.screenshot : null
    this.geometry.set(keyOf(caller.sessionId, app), { screenshot: screenshot ?? this.geometry.get(keyOf(caller.sessionId, app))?.screenshot ?? null })
    const dialog = dialogOf(parsed)
    const lines = [
      ...(did === null ? [] : [this.deps.say('did', { app, action: did })]),
      ...(did === null || state.effect === undefined ? [] : [this.deps.say(`effect-${state.effect.kind}`, { note: state.effect.note ?? '' }).trim()]),
      ...(dialog === null ? [] : [this.deps.say('dialog', { app, index: dialog.index, buttons: dialog.buttons.length === 0 ? '?' : dialog.buttons.map((n) => `[${n}]`).join('、') })]),
      untrustedText(app, tree === '' ? this.deps.say('empty-tree') : tree, this.deps.say('untrusted', { app })),
      ...(screenshot === null ? [] : [this.deps.say('screenshot', { app, width: screenshot.width, height: screenshot.height })]),
    ]
    return { text: lines.join('\n\n'), screenshot, frame: state.screenshot ?? null }
  }

  private facts(caller: ComputerCaller, app: string, approved: boolean): ComputerCallFacts {
    return { sessionId: caller.sessionId, app, approved, signal: caller.signal }
  }
}

function lookOptions(): ComputerLookOptions {
  return { screenshot: true, maxLongEdge: COMPUTER_SCREENSHOT_LONG_EDGE }
}

function elementIndexOf(action: ComputerAction): number | null {
  switch (action.kind) {
    case 'click':
    case 'scroll': return 'element' in action.target ? action.target.element : null
    case 'drag': return 'element' in action.from ? action.from.element : null
    case 'set_value':
    case 'secondary_action':
    case 'select_text': return action.element
    case 'type':
    case 'key': return null
  }
}

export function describe(action: ComputerAction, element: ComputerElement | null): string {
  const what = element === null ? '' : `「${element.label.trim() === '' ? (element.role || '无文字元素') : element.label.trim().slice(0, 40)}」`
  const at = (target: ComputerTarget): string => ('element' in target ? `${what || `#${target.element}`}` : `坐标 (${target.x}, ${target.y})`)
  switch (action.kind) {
    case 'click': return `${action.count > 1 ? '双击' : action.button === 'right' ? '右键点' : '点'}${at(action.target)}`
    case 'set_value': return `把${what || `#${action.element}`}填成「${action.value.slice(0, 40)}」`
    case 'type': return `输入 ${action.text.length} 个字`
    case 'key': return `按 ${action.keys}`
    case 'scroll': return `在${at(action.target)}上往${{ up: '上', down: '下', left: '左', right: '右' }[action.direction]}滚`
    case 'drag': return `从${at(action.from)}拖到${at(action.to)}`
    case 'secondary_action': return `对${what || `#${action.element}`}做「${action.action}」`
    case 'select_text': return `选中${what || `#${action.element}`}里第 ${action.start}–${action.end} 个字`
  }
}

function renderApps(apps: readonly ComputerAppInfo[]): string {
  if (apps.length === 0) return '(没有正在运行或最近用过的 app)'
  return apps.map((app) => `${app.name}${app.bundleId === null ? '' : ` (${app.bundleId})`}${app.running ? ' · 运行中' : ''}`).join('\n')
}

function keyOf(sessionId: string, app: string): string {
  return `${sessionId}\u0000${app.toLowerCase()}`
}
