import type { ExtensionApi, ToolQuestion } from '@onething/backend-next/extension'
import type { ComputerActivityFeed, ComputerStep } from './computer-activity.js'
import { appRuleOf, appVerdictOf, type ComputerAppRule } from './computer-apps.js'
import type { ComputerAction, ComputerAppInfo, ComputerAppState, ComputerCallFacts, ComputerDriver, ComputerElement, ComputerFrame, ComputerLookOptions, ComputerScreenshot, ComputerTarget, ComputerWindowInfo } from './computer-driver.js'
import { dialogOf, ElementMemory, elementsFromText, renderElements, StaleElementError, untrustedText } from './computer-elements.js'
import type { ComputerGrantLevel, ComputerGrants } from './computer-grants.js'
import type { ComputerLease } from './computer-lease.js'
import { judgeSensitive } from './computer-sensitive.js'
import { appKeyOf, type ComputerSettings } from './computer-settings.js'

/** 三档效果:看、动、敏感。敏感那一档 YOLO 下也问。 */
export const COMPUTER_VIEW_EFFECT = 'computer_view'
export const COMPUTER_ACT_EFFECT = 'computer_act'
export const COMPUTER_CONSEQUENTIAL_EFFECT = 'computer_consequential'
/** 要前台的 app:每个会话里每个 app 第一次要切前台时问,YOLO 下也问,不能「以后不再问」。 */
export const COMPUTER_FOREGROUND_EFFECT = 'computer_foreground'

/** computer wait 最多等这么久(秒);缺省等 1 秒。 */
export const COMPUTER_WAIT_MAX_SECONDS = 10
export const COMPUTER_WAIT_DEFAULT_SECONDS = 1

/** 「不许操控」名单要对上 app 的别名(显示名、bundle id)时,app 列表缓存这么久。 */
export const COMPUTER_APPS_CACHE_MS = 30_000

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
  /** computer wait 用的钟;不给就用真钟。 */
  readonly clock?: Pick<ExtensionApi['clock'], 'setTimeout' | 'now'>
}

/** 放大看的那一块:按最近一次交给模型的截图的像素算。 */
export interface ComputerRegion {
  readonly x: number
  readonly y: number
  readonly width: number
  readonly height: number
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
  /** 这个会话里已经答应过可以切到前台的 app(会话 × app);不进设置,不给「以后不再问」。 */
  private readonly foregroundOk = new Set<string>()
  private apps: { readonly at: number; readonly rows: readonly ComputerAppInfo[] } | null = null

  constructor(private readonly deps: ComputerOperatorDeps) {}

  async listApps(caller: ComputerCaller): Promise<ComputerOutcome> {
    const driver = await this.deps.driver()
    const apps = await driver.listApps(this.facts(caller, '', true))
    this.apps = { at: this.now(), rows: apps }
    const never = this.neverKeys()
    return { text: renderApps(apps, (row) => never.has(appKeyOf(row.name)) || (row.bundleId !== null && never.has(appKeyOf(row.bundleId)))), screenshot: null, frame: null }
  }

  async look(caller: ComputerCaller, app: string, wantScreenshot: boolean | undefined, window?: number): Promise<ComputerOutcome> {
    const { rule, driver } = await this.viewable(app)
    this.deps.lease.take(caller.sessionId, app)
    const looking: PendingStep = { text: window === undefined ? `查看 ${app}` : `查看 ${app} 的窗口 ${window}`, action: null, element: null }
    await this.permit(caller, app, rule, 'view', looking)
    const state = await this.watched(caller, app, looking, () => driver.look(this.facts(caller, app, true), { ...lookOptions(), ...(window === undefined ? {} : { window }) }))
    this.step(caller, app, 'look', looking, { ...(state.screenshot === undefined ? {} : { shot: state.screenshot }) })
    return this.outcome(caller, app, state, wantScreenshot, null)
  }

  /** 在后台打开一个 app(不激活、不抬窗口)并看一眼;开着、有窗口的直接看。和 look 同一档授权(查看)。 */
  async open(caller: ComputerCaller, app: string, wantScreenshot: boolean | undefined): Promise<ComputerOutcome> {
    const { rule, driver } = await this.viewable(app)
    const open = driver.open?.bind(driver)
    if (open === undefined) throw new ComputerRefusedError(this.deps.say('cannot-open', { app }))
    this.deps.lease.take(caller.sessionId, app)
    const opening: PendingStep = { text: `打开 ${app}`, action: null, element: null }
    await this.permit(caller, app, rule, 'view', opening)
    const state = await this.watched(caller, app, opening, () => open(this.facts(caller, app, true), lookOptions()))
    this.step(caller, app, 'look', opening, { ...(state.screenshot === undefined ? {} : { shot: state.screenshot }) })
    return this.outcome(caller, app, state, wantScreenshot, null)
  }

  /** 列这个 app 的窗口(编号给 look --window 用)。和 look 同一档授权。 */
  async windows(caller: ComputerCaller, app: string): Promise<ComputerOutcome> {
    const { rule, driver } = await this.viewable(app)
    const list = driver.windows?.bind(driver)
    if (list === undefined) throw new ComputerRefusedError(this.deps.say('cannot-windows', { app }))
    this.deps.lease.take(caller.sessionId, app)
    const listing: PendingStep = { text: `列出 ${app} 的窗口`, action: null, element: null }
    await this.permit(caller, app, rule, 'view', listing)
    const windows = await this.watched(caller, app, listing, () => list(this.facts(caller, app, true)))
    return { text: renderWindows(app, windows, (text) => untrustedText(app, text, this.deps.say('untrusted-titles', { app })), this.deps.say('no-windows', { app })), screenshot: null, frame: null }
  }

  /**
   * 放大看一块:region 按最近一次交给模型的截图的像素算,换成屏幕点交给驱动,截出来的图按原始分辨率(长边仍不超过上限)交给模型。
   * 之后按坐标操作就按这张放大图的像素算(它成了「最近一次截图」),要回到整扇窗口就再 look --screenshot。
   */
  async zoom(caller: ComputerCaller, app: string, region: ComputerRegion): Promise<ComputerOutcome> {
    const { rule, driver } = await this.viewable(app)
    const zoom = driver.zoom?.bind(driver)
    if (zoom === undefined) throw new ComputerRefusedError(this.deps.say('cannot-zoom', { app }))
    const key = keyOf(caller.sessionId, app)
    const base = this.geometry.get(key)?.screenshot ?? null
    if (base === null) throw new ComputerRefusedError(this.deps.say('no-screenshot', { app }))
    if (region.width <= 0 || region.height <= 0) throw new ComputerRefusedError(this.deps.say('zoom-empty', { app }))
    this.deps.lease.take(caller.sessionId, app)
    const zooming: PendingStep = { text: `放大看 ${app} 的一块`, action: null, element: null }
    await this.permit(caller, app, rule, 'view', zooming)
    const screen: ComputerFrame = {
      x: base.origin.x + region.x * base.pointsPerPixel,
      y: base.origin.y + region.y * base.pointsPerPixel,
      width: region.width * base.pointsPerPixel,
      height: region.height * base.pointsPerPixel,
    }
    const shot = await this.watched(caller, app, zooming, () => zoom(this.facts(caller, app, true), screen, { maxLongEdge: COMPUTER_SCREENSHOT_LONG_EDGE }))
    this.geometry.set(key, { screenshot: shot })
    this.step(caller, app, 'look', zooming)
    return { text: this.deps.say('zoomed', { app, width: shot.width, height: shot.height }), screenshot: shot, frame: shot }
  }

  /** 等一会儿再看:界面要过一阵才变(加载、动画、Electron 被挡住时停了刷新)时用,别连着 look。 */
  async wait(caller: ComputerCaller, app: string, seconds: number | undefined, wantScreenshot: boolean | undefined): Promise<ComputerOutcome> {
    await this.viewable(app)
    const wanted = seconds ?? COMPUTER_WAIT_DEFAULT_SECONDS
    const ms = Math.round(Math.min(Math.max(Number.isFinite(wanted) ? wanted : COMPUTER_WAIT_DEFAULT_SECONDS, 0.1), COMPUTER_WAIT_MAX_SECONDS) * 1000)
    await this.sleep(ms, caller.signal)
    const after = await this.look(caller, app, wantScreenshot)
    return { ...after, text: `${this.deps.say('waited', { app, seconds: ms / 1000 })}\n\n${after.text}` }
  }

  async act(caller: ComputerCaller, app: string, action: ComputerAction, options: { readonly consequential?: boolean; readonly wantScreenshot?: boolean; readonly foreground?: boolean } = {}): Promise<ComputerOutcome> {
    const rule = appRuleOf(app)
    this.refuseIfBarred(app, rule)
    await this.refuseIfNever(app)
    this.refuseByClass(app, rule, action)
    this.refuseSelfWhileAsking(app, rule)
    const driver = await this.deps.driver()
    if (driver.canAct === false) throw new ComputerRefusedError(this.deps.say('cannot-act', { app }))
    const foreground = options.foreground === true && usesForeground(action)
    if (foreground && driver.canForeground !== true) throw new ComputerRefusedError(this.deps.say('cannot-foreground', { app }))
    if (foreground && rule.class === 'self') throw new ComputerRefusedError(this.deps.say('self-foreground', { app }))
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
    if (foreground && !this.foregroundOk.has(keyOf(caller.sessionId, app))) {
      await this.asking(caller, app, doing, () => caller.ask({ kind: COMPUTER_FOREGROUND_EFFECT, title: this.deps.say('foreground-title', { app }), waivable: false }))
      this.foregroundOk.add(keyOf(caller.sessionId, app))
    }
    this.deps.log.info('computer action', { sessionId: caller.sessionId, app, action: action.kind, element: element?.label.slice(0, 80) ?? null, sensitive: verdict.sensitive, foreground })
    try {
      this.refuseSelfWhileAsking(app, rule)
    } catch (err) {
      this.step(caller, app, 'refused', doing)
      throw err
    }
    const facts = this.facts(caller, app, true)
    this.step(caller, app, 'before', doing)
    const after = await this.watched(caller, app, doing, async () => await driver.act(facts, resolved, { ...lookOptions(), ...(foreground ? { foreground: true } : {}) }) ?? await driver.look(facts, lookOptions()))
    this.step(caller, app, 'after', doing, { ...(after.screenshot === undefined ? {} : { shot: after.screenshot }), ...(after.effect === undefined ? {} : { effect: after.effect }) })
    if (element !== null && (action.kind === 'click' || action.kind === 'set_value')) this.focused.set(keyOf(caller.sessionId, app), element)
    return this.outcome(caller, app, after, options.wantScreenshot, doing.text)
  }

  /** 这一轮结束或被中止:还租约,忘掉焦点;序号表留着(下一轮还能按序号接着做)。 */
  settled(sessionId: string): void {
    this.deps.lease.release(sessionId)
    for (const key of [...this.focused.keys()]) if (key.startsWith(`${sessionId}\u0000`)) this.focused.delete(key)
  }

  /** 看一类的子命令(look、open、windows、zoom、wait)共同的门:分级表拦、用户的「不许操控」名单拦,再拿驱动。 */
  private async viewable(app: string): Promise<{ readonly rule: ComputerAppRule; readonly driver: ComputerDriver }> {
    const rule = appRuleOf(app)
    this.refuseIfBarred(app, rule)
    await this.refuseIfNever(app)
    return { rule, driver: await this.deps.driver() }
  }

  private neverKeys(): ReadonlySet<string> {
    const list = this.deps.settings().neverApps
    return new Set((Array.isArray(list) ? list : []).filter((one): one is string => typeof one === 'string').map(appKeyOf).filter((one) => one !== ''))
  }

  /**
   * 用户自己的「不许操控」名单(设置页加的):看也不许、动也不许,不出卡,YOLO 也绕不过。名单里写的可以是显示名或 bundle id;
   * 模型写的名字直接对不上时,按 app 列表(缓存 30 秒)找到同一个 app 的别名再对一次,写「微信」也拦得住「WeChat」。
   */
  private async refuseIfNever(app: string): Promise<void> {
    const never = this.neverKeys()
    if (never.size === 0) return
    const refuse = (): never => { throw new ComputerRefusedError(this.deps.say('never-app', { app })) }
    const key = appKeyOf(app)
    if (never.has(key)) refuse()
    const rows = await this.appRows()
    const row = rows.find((one) => appKeyOf(one.name) === key || (one.bundleId !== null && appKeyOf(one.bundleId) === key))
    if (row !== undefined && (never.has(appKeyOf(row.name)) || (row.bundleId !== null && never.has(appKeyOf(row.bundleId))))) refuse()
  }

  private async appRows(): Promise<readonly ComputerAppInfo[]> {
    const cached = this.apps
    if (cached !== null && this.now() - cached.at < COMPUTER_APPS_CACHE_MS) return cached.rows
    try {
      const driver = await this.deps.driver()
      const rows = await driver.listApps({ sessionId: '', app: '', approved: true, signal: AbortSignal.timeout(5_000) })
      this.apps = { at: this.now(), rows }
      return rows
    } catch (err) {
      this.deps.log.warn('computer apps for never list failed', { problem: err instanceof Error ? err.message : String(err) })
      return cached?.rows ?? []
    }
  }

  private now(): number {
    return this.deps.clock?.now() ?? Date.now()
  }

  private sleep(ms: number, signal: AbortSignal): Promise<void> {
    return new Promise((resolve, reject) => {
      const stopped = (): Error => (signal.reason instanceof Error ? signal.reason : new Error('aborted'))
      if (signal.aborted) { reject(stopped()); return }
      let cancel: () => void = () => undefined
      const onAbort = (): void => { cancel(); reject(stopped()) }
      const done = (): void => { signal.removeEventListener('abort', onAbort); resolve() }
      if (this.deps.clock !== undefined) {
        cancel = this.deps.clock.setTimeout(done, ms)
      } else {
        const handle = setTimeout(done, ms)
        cancel = () => { clearTimeout(handle) }
      }
      signal.addEventListener('abort', onAbort, { once: true })
    })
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
      ...(state.notice === undefined ? [] : [`(${state.notice})`]),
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

function renderApps(apps: readonly ComputerAppInfo[], never: (app: ComputerAppInfo) => boolean = () => false): string {
  if (apps.length === 0) return '(没有正在运行或最近用过的 app)'
  return apps.map((app) => `${app.name}${app.bundleId === null ? '' : ` (${app.bundleId})`}${app.running ? ' · 运行中' : ''}${never(app) ? ' · 用户设了不许操控' : ''}`).join('\n')
}

/** 窗口列表:编号、在不在屏上、大小;标题是别的程序的文字,包成外部内容。 */
function renderWindows(app: string, windows: readonly ComputerWindowInfo[], wrap: (text: string) => string, empty: string): string {
  if (windows.length === 0) return empty
  const rows = windows.map((one, at) => `窗口 ${one.id}${at === 0 ? '(最上层)' : ''}${one.onScreen ? '' : '(不在当前桌面或已最小化)'} ${Math.round(one.frame.width)}×${Math.round(one.frame.height)} "${one.title.replace(/\s+/g, ' ').slice(0, 120)}"`)
  return `${app} 有 ${windows.length} 扇窗口(look ${JSON.stringify(app)} --window <编号> 看某一扇):\n\n${wrap(rows.join('\n'))}`
}

/** 有前台做法的动作:合成键鼠的那几种;填值、选字、次要动作走无障碍接口,不用切前台。 */
export function usesForeground(action: ComputerAction): boolean {
  return action.kind === 'click' || action.kind === 'scroll' || action.kind === 'drag' || action.kind === 'type' || action.kind === 'key'
}

function keyOf(sessionId: string, app: string): string {
  return `${sessionId}\u0000${app.toLowerCase()}`
}
