import path from 'node:path'
import type { ToolResultData } from '@onething/contract/stages'
import type { BrowserActOp, BrowserOp, BrowserPage, BrowserReply, BrowserTab } from '@onething/contract/browser'
import { READS_ANYTHING, Tool, type ToolContext, type ToolTouches } from '@onething/backend-next/extension'
import type { BrowserAsk } from './browser-desk.js'
import { seenTextOf, urlSeenIn } from './browser-sources.js'
import { describeAct, judgeBrowserAct } from './browser-sensitive.js'
import { BrowserPace } from './browser-pace.js'
import type { FoldedMessage } from '@onething/contract/session-fold'

export const BROWSER_TOOL_TEXT = 'browser-tool.md'

export const BROWSER_NAVIGATE_ACTION = 'browser_navigate'

/**
 * 替用户出声的那一档(发帖、评论、私信、点赞、关注、提交):不开 YOLO 时问;YOLO 下不问;
 * 卡上可以选「这个会话里不再问」(12-31 用户拍定:YOLO 全放行,问得太多)。
 */
export const BROWSER_SPEAK_ACTION = 'browser_speak'

/** upload 一次最多几个文件、每个最大多少。 */
export const BROWSER_UPLOAD_MAX_FILES = 10
export const BROWSER_UPLOAD_MAX_BYTES = 100 * 1024 * 1024

export const BROWSER_PART_CHARS = 20_000

export const BROWSER_LIST_LIMIT = 60

const ACTIONS = ['tabs', 'open', 'navigate', 'back', 'read', 'scroll', 'find', 'screenshot', 'click', 'type', 'select', 'key', 'upload', 'handoff', 'close'] as const

type BrowserAction = (typeof ACTIONS)[number]

const ACTS: ReadonlySet<BrowserAction> = new Set<BrowserActOp>(['click', 'type', 'select', 'key', 'upload'])

const NEEDS_TAB: ReadonlySet<BrowserAction> = new Set(['navigate', 'back', 'read', 'scroll', 'find', 'screenshot', 'click', 'type', 'select', 'key', 'upload', 'handoff', 'close'])

/**
 * 深搜那种一次性 run 里不许的动作:点击、输入、选择、按键、上传会改页面,交给用户登录要有人在看 —— 那里没有人在看这条对话,
 * 卡也没人答。第三期只让深搜用 agent 浏览器看(开、跳转、读、滚动、找、截图、关)。
 */
const RESEARCH_REFUSED: ReadonlySet<BrowserAction> = new Set(['click', 'type', 'select', 'key', 'upload', 'handoff'])

const NEEDS_REF: ReadonlySet<BrowserAction> = new Set(['click', 'type', 'select', 'upload'])

const TEXT_LIMIT = 5_000

const UNTRUSTED_END = /<\s*\/\s*(?=untrusted-content)/gi

interface BrowserArgs {
  readonly action: BrowserAction
  readonly tab?: string
  readonly url?: string
  readonly direction?: 'down' | 'up'
  readonly part: number
  readonly text?: string
  readonly ref?: string
  readonly keys?: string
  readonly replace?: boolean
  readonly submit?: boolean
  readonly consequential?: boolean
  readonly files?: readonly string[]
}

export interface BrowserToolLease {
  take(sessionId: string): void
}

export interface BrowserToolDeps {
  ask(request: BrowserAsk): Promise<BrowserReply>
  hasShell(): boolean
  messages(sessionId: string): Promise<readonly FoldedMessage[]>
  /**
   * 没有账本可读的会话(深搜的一次性 run)里,联网工具交给它的文字(web_search / web_fetch 另记的那一份)。
   * 不给 = 这种会话里只认 agent 浏览器自己读到的链接。
   */
  seenElsewhere?(sessionId: string): string
  activity(event: BrowserActivityEvent): void
  readonly lease?: BrowserToolLease
  /** 出声按站点限速(`browser-pace.ts`)。不给 = 用缺省规则、按系统时钟。 */
  readonly pace?: BrowserPace
}

export interface BrowserActivityEvent {
  readonly sessionId: string
  readonly op: BrowserOp
  readonly phase: 'start' | 'done' | 'failed'
  readonly tabId: string | null
  readonly url: string | null
  readonly title: string | null
  readonly detail: string | null
}

export class BrowserTool extends Tool<BrowserArgs> {
  readonly id = 'browser'
  readonly textFile = BROWSER_TOOL_TEXT
  readonly inputSchema = {
    type: 'object',
    properties: {
      action: { type: 'string', enum: [...ACTIONS] },
      tab: { type: 'string' },
      url: { type: 'string' },
      direction: { type: 'string', enum: ['down', 'up'] },
      part: { type: 'number' },
      text: { type: 'string' },
      ref: { type: 'string' },
      keys: { type: 'string' },
      replace: { type: 'boolean' },
      submit: { type: 'boolean' },
      consequential: { type: 'boolean' },
      files: { type: 'array', items: { type: 'string' } },
    },
    required: ['action'],
  }

  private readonly pages = new Map<string, BrowserPage>()

  /** 用户在卡上选了「这个会话里不再问」的会话:出声那一档 / 打开对话里没出现过的网址那一档。只记在内存里,后端重启就忘。 */
  private readonly speakFree = new Set<string>()
  private readonly navigateFree = new Set<string>()

  private readonly pace: BrowserPace

  constructor(private readonly deps: BrowserToolDeps) {
    super()
    this.pace = deps.pace ?? new BrowserPace({ now: () => Date.now() })
  }

  parse(args: unknown): BrowserArgs {
    const action = this.requireString(args, 'action') as BrowserAction
    if (!ACTIONS.includes(action)) throw this.argsError(`action 只能是 ${ACTIONS.join(' / ')}`)
    const tab = this.optionalString(args, 'tab')
    if (NEEDS_TAB.has(action) && tab === undefined) throw this.argsError(`${action} 要给 tab(用 tabs 或 open 的结果里的编号)`)
    const url = this.optionalString(args, 'url')
    if ((action === 'open' || action === 'navigate') && url === undefined) throw this.argsError(`${action} 要给 url`)
    if (url !== undefined && !/^https?:\/\//i.test(url)) throw this.argsError('url 只收 http 或 https 网址')
    const direction = this.optionalString(args, 'direction')
    if (direction !== undefined && direction !== 'down' && direction !== 'up') throw this.argsError('direction 只能是 down 或 up')
    const part = this.optionalNumber(args, 'part') ?? 1
    if (!Number.isInteger(part) || part < 1) throw this.argsError('part 要是从 1 数的整数')
    const rawText = (args as Record<string, unknown> | null)?.['text']
    // type 要原样的字(行尾的换行、空格都算数;空串 = 清空输入框),别的动作照常去掉首尾空白。
    const text = action === 'type' ? (typeof rawText === 'string' ? rawText : undefined) : this.optionalString(args, 'text')
    if ((action === 'find' || action === 'type' || action === 'select') && text === undefined) throw this.argsError(`${action} 要给 text`)
    if (text !== undefined && text.length > TEXT_LIMIT) throw this.argsError(`text 最多 ${TEXT_LIMIT} 字`)
    const ref = this.optionalString(args, 'ref')
    if (NEEDS_REF.has(action) && ref === undefined) throw this.argsError(`${action} 要给 ref(read 列出的元素编号,如 e12)`)
    const keys = this.optionalString(args, 'keys')
    if (action === 'key' && (keys === undefined || keys.trim() === '')) throw this.argsError('key 要给 keys,如 Enter、Escape、Tab、ArrowDown、Control+A')
    const replace = this.optionalBoolean(args, 'replace')
    const submit = this.optionalBoolean(args, 'submit')
    const consequential = this.optionalBoolean(args, 'consequential')
    const files = this.optionalFiles(args)
    if (action === 'upload' && files === undefined) throw this.argsError('upload 要给 files(会话工作目录里的文件路径,可以写相对路径)')
    return {
      action,
      part,
      ...(tab !== undefined ? { tab } : {}),
      ...(url !== undefined ? { url } : {}),
      ...(direction !== undefined ? { direction } : {}),
      ...(text !== undefined ? { text } : {}),
      ...(ref !== undefined ? { ref } : {}),
      ...(keys !== undefined ? { keys } : {}),
      ...(replace !== undefined ? { replace } : {}),
      ...(submit !== undefined ? { submit } : {}),
      ...(consequential !== undefined ? { consequential } : {}),
      ...(files !== undefined ? { files } : {}),
    }
  }

  private optionalFiles(args: unknown): string[] | undefined {
    const value = (args as Record<string, unknown> | null)?.['files']
    if (value === undefined || value === null) return undefined
    const list = typeof value === 'string' ? [value] : value
    if (!Array.isArray(list) || list.length === 0 || !list.every((item): item is string => typeof item === 'string' && item.trim() !== '')) throw this.argsError('files 要是一组文件路径')
    if (list.length > BROWSER_UPLOAD_MAX_FILES) throw this.argsError(`files 一次最多 ${BROWSER_UPLOAD_MAX_FILES} 个`)
    return list.map((item) => item.trim())
  }

  private optionalBoolean(args: unknown, key: string): boolean | undefined {
    const value = (args as Record<string, unknown> | null)?.[key]
    if (value === undefined || value === null) return undefined
    if (typeof value !== 'boolean') throw this.argsError(`${key} 要是 true 或 false`)
    return value
  }

  override touches(): Promise<ToolTouches> {
    return Promise.resolve(READS_ANYTHING)
  }

  override callLabel(args: BrowserArgs): string {
    return ['browser', args.action, args.url ?? args.ref ?? args.keys ?? args.tab ?? ''].join(' ').trim()
  }

  async run(args: BrowserArgs, ctx: ToolContext): Promise<ToolResultData> {
    if (!this.deps.hasShell()) throw new Error(ctx.text('result no-shell'))
    if (args.action === 'find') return { text: this.find(args, ctx) }
    if (args.action === 'read' && args.part > 1) return { text: this.pageText(this.kept(ctx.sessionId, args.tab ?? '', ctx), args.part, ctx) }
    const record = await this.recordOf(ctx)
    if (record.research && RESEARCH_REFUSED.has(args.action)) throw new Error(ctx.text('result research-look-only', { action: args.action }))
    if (ACTS.has(args.action)) return { text: await this.act(args, ctx) }
    if (args.url !== undefined) await this.permitAddress(args.url, record.seen, ctx)
    const op: BrowserOp = args.action as BrowserOp
    // 一次性 run 开的标签、画的进度记在发起它的那条会话名下(桌面按它把标签放进那条会话),不记在一个界面上不存在的会话下。
    const owner = record.research ? ctx.origin.sessionId : ctx.sessionId
    this.deps.activity({ sessionId: owner, op, phase: 'start', tabId: args.tab ?? null, url: args.url ?? null, title: null, detail: null })
    let reply: BrowserReply
    try {
      reply = await this.deps.ask({
        sessionId: owner,
        op,
        ...(args.tab !== undefined ? { tabId: args.tab } : {}),
        ...(args.url !== undefined ? { url: args.url } : {}),
        ...(args.direction !== undefined ? { direction: args.direction } : {}),
      })
    } catch (error) {
      this.deps.activity({ sessionId: owner, op, phase: 'failed', tabId: args.tab ?? null, url: args.url ?? null, title: null, detail: null })
      throw error
    }
    const tabId = reply.tab?.id ?? args.tab ?? null
    if (reply.problem !== null) {
      this.deps.activity({ sessionId: owner, op, phase: 'failed', tabId, url: reply.tab?.url ?? args.url ?? null, title: reply.tab?.title ?? null, detail: null })
      throw new Error(ctx.text(`result problem-${reply.problem}`, { tab: tabId ?? '' }))
    }
    this.deps.activity({ sessionId: owner, op, phase: 'done', tabId, url: reply.page?.url ?? reply.tab?.url ?? null, title: reply.page?.title ?? reply.tab?.title ?? null, detail: null })
    return this.answer(args, reply, ctx)
  }

  /**
   * 第二期的四个动作。先请桌面 inspect 那个元素(拿现场的事实,不信上一次快照),按元素事实判:
   * 一律拒绝的直接报错;替用户出声的出卡问(YOLO 下不问;卡上能选这个会话里不再问);upload 先核对文件在工作目录里;
   * 然后请桌面去做,交回做完之后的页面(同一页只交新出现的内容,换了页交整页第一段)。
   */
  private async act(args: BrowserArgs, ctx: ToolContext): Promise<string> {
    const kind = args.action as BrowserActOp
    const tabId = args.tab ?? ''
    const files = kind === 'upload' ? await this.uploadable(args.files ?? [], ctx) : undefined
    this.deps.lease?.take(ctx.sessionId)
    const inspected = await this.deps.ask({ sessionId: ctx.sessionId, op: 'inspect', tabId, ...(args.ref !== undefined ? { ref: args.ref } : {}) })
    if (inspected.problem !== null) throw new Error(ctx.text(`result problem-${inspected.problem}`, { tab: tabId, ref: args.ref ?? '' }))
    const element = inspected.element
    if (args.ref !== undefined && element === null) throw new Error(ctx.text('result problem-stale-ref', { tab: tabId, ref: args.ref }))
    const facts = {
      kind,
      element,
      modelAsked: args.consequential === true,
      ...(args.text !== undefined ? { text: args.text } : {}),
      ...(args.submit !== undefined ? { submit: args.submit } : {}),
      ...(args.keys !== undefined ? { keys: args.keys } : {}),
      ...(files !== undefined ? { files } : {}),
    }
    const verdict = judgeBrowserAct(facts)
    if (verdict.kind === 'refused') throw new Error(ctx.text(`result refused-${verdict.why}`, { tab: tabId, ref: args.ref ?? '' }))
    const what = describeAct(facts)
    const where = hostOf(inspected.tab?.url ?? this.pages.get(this.keyOf(ctx.sessionId, tabId))?.url ?? '')
    if (verdict.kind === 'speaks' && !this.speakFree.has(ctx.sessionId)) {
      await ctx.sys.ask({
        kind: BROWSER_SPEAK_ACTION,
        title: ctx.text('result ask-speak', { where, what, why: verdict.why }),
        always: { label: ctx.text('result always-speak'), remember: () => { this.speakFree.add(ctx.sessionId); return Promise.resolve() } },
      })
    }
    const paced = verdict.kind === 'speaks' ? await this.paceSpeaking(where, what, ctx) : 0
    const before = this.pages.get(this.keyOf(ctx.sessionId, tabId))
    const activity = { sessionId: ctx.sessionId, op: kind, tabId, detail: what }
    this.deps.activity({ ...activity, phase: 'start', url: inspected.tab?.url ?? null, title: inspected.tab?.title ?? null })
    let reply: BrowserReply
    try {
      reply = await this.deps.ask({
        sessionId: ctx.sessionId,
        op: kind,
        tabId,
        ...(args.ref !== undefined ? { ref: args.ref } : {}),
        ...(args.text !== undefined ? { text: args.text } : {}),
        ...(args.keys !== undefined ? { keys: args.keys } : {}),
        ...(kind === 'type' ? { replace: args.replace ?? true, submit: args.submit ?? false } : {}),
        ...(files !== undefined ? { files } : {}),
      })
    } catch (error) {
      this.deps.activity({ ...activity, phase: 'failed', url: inspected.tab?.url ?? null, title: inspected.tab?.title ?? null })
      throw error
    }
    if (reply.problem !== null) {
      this.deps.activity({ ...activity, phase: 'failed', url: reply.tab?.url ?? null, title: reply.tab?.title ?? null })
      throw new Error(ctx.text(`result problem-${reply.problem}`, { tab: tabId, ref: args.ref ?? '' }))
    }
    if (verdict.kind === 'speaks') this.pace.record(where)
    this.deps.activity({ ...activity, phase: 'done', url: reply.page?.url ?? reply.tab?.url ?? null, title: reply.page?.title ?? reply.tab?.title ?? null })
    const waited = paced > 0 ? `\n${ctx.text('result paced', { where, seconds: String(Math.round(paced / 1000)) })}` : ''
    const header = `${ctx.text('result tab', { tab: tabId })}\n${ctx.text('result did', { what })}${waited}`
    if (reply.page === null) return `${header}\n${ctx.text('result no-page', { tab: tabId })}`
    this.pages.set(this.keyOf(ctx.sessionId, tabId), reply.page)
    if (before !== undefined && before.url === reply.page.url) return `${header}\n${this.scrollText(before, reply.page, ctx)}`
    return `${header}\n${ctx.text('result moved', { url: reply.page.url })}\n${this.pageText(reply.page, 1, ctx)}`
  }

  /**
   * 出声按站点限速(`browser-pace.ts`):这个站点上一段时间里出声太多次,先出卡问人(YOLO 下也问、不能「不再问」,
   * 答允许后那个站点重新计数);离上一次出声不够久,先等够(用户停掉这一轮就不等了)。答等了多少毫秒。
   */
  private async paceSpeaking(where: string, what: string, ctx: ToolContext): Promise<number> {
    const plan = this.pace.plan(where)
    if (plan.overCap !== null) {
      await ctx.sys.ask({
        kind: BROWSER_SPEAK_ACTION,
        title: ctx.text('result ask-speak-burst', { where, what, count: String(plan.overCap.count), minutes: String(Math.round(plan.overCap.windowMs / 60_000)) }),
        waivable: false,
      })
      this.pace.forgive(where)
    }
    if (plan.waitMs <= 0) return 0
    await new Promise<void>((resolve, reject) => {
      if (ctx.signal.aborted) { reject(ctx.signal.reason instanceof Error ? ctx.signal.reason : new Error('aborted')); return }
      const onAbort = (): void => { cancel(); reject(ctx.signal.reason instanceof Error ? ctx.signal.reason : new Error('aborted')) }
      const cancel = ctx.clock.setTimeout(() => { ctx.signal.removeEventListener('abort', onAbort); resolve() }, plan.waitMs)
      ctx.signal.addEventListener('abort', onAbort, { once: true })
    })
    return plan.waitMs
  }

  /**
   * 这个会话有没有账本,以及对话里出现过的文字(来源规则照它判)。读不到账本的是深搜那种一次性 run:没有人在看这条对话,
   * 也没有人能答卡,所以那里只许看(见 `RESEARCH_REFUSED`);出现过的文字取发起它的会话、联网工具另记的那一份,
   * 和 agent 浏览器自己在这个 run 里读到的链接。
   */
  private async recordOf(ctx: ToolContext): Promise<{ readonly research: boolean; readonly seen: string }> {
    try {
      return { research: false, seen: seenTextOf(await this.deps.messages(ctx.sessionId)) }
    } catch {
      const origin = ctx.origin.sessionId === ctx.sessionId ? '' : seenTextOf(await this.deps.messages(ctx.origin.sessionId).catch(() => []))
      const own = [...this.pages.entries()].filter(([key]) => key.startsWith(this.keyOf(ctx.sessionId, ''))).flatMap(([, page]) => [page.url, ...page.links.map((link) => link.href)])
      return { research: true, seen: [origin, this.deps.seenElsewhere?.(ctx.sessionId) ?? '', ...own].join('\n') }
    }
  }

  private async permitAddress(url: string, seen: string, ctx: ToolContext): Promise<void> {
    if (urlSeenIn(seen, url) || this.navigateFree.has(ctx.sessionId)) return
    await ctx.sys.ask({
      kind: BROWSER_NAVIGATE_ACTION,
      title: ctx.text('result ask-open-unseen', { url }),
      always: { label: ctx.text('result always-open'), remember: () => { this.navigateFree.add(ctx.sessionId); return Promise.resolve() } },
    })
  }

  /**
   * upload 的文件:相对路径按会话工作目录解;先按字面看在不在工作目录里(在外面的不去碰,免得先弹一张读文件的卡再拒),
   * 再经 ctx.sys.open 解开链接,解开之后也必须还在工作目录里、是普通文件、不超过上限。答绝对路径(解开链接后的)。
   */
  private async uploadable(files: readonly string[], ctx: ToolContext): Promise<string[]> {
    const workdir = ctx.workdir
    if (workdir === null) throw new Error(ctx.text('result upload-no-workdir'))
    const within = (root: string, target: string): boolean => {
      const inside = path.relative(root, target)
      return inside !== '' && !inside.startsWith('..') && !path.isAbsolute(inside)
    }
    const root = (await ctx.sys.open(workdir, 'read')).realPath
    const out: string[] = []
    for (const file of files) {
      if (!within(path.resolve(workdir), path.resolve(workdir, file))) throw new Error(ctx.text('result upload-outside', { file }))
      const opened = await ctx.sys.open(path.resolve(workdir, file), 'read')
      if (!within(root, opened.realPath)) throw new Error(ctx.text('result upload-outside', { file }))
      const facts = await opened.facts().catch(() => null)
      if (facts === null) throw new Error(ctx.text('result upload-missing', { file }))
      if (!facts.isFile) throw new Error(ctx.text('result upload-not-file', { file }))
      if (facts.size > BROWSER_UPLOAD_MAX_BYTES) throw new Error(ctx.text('result upload-too-big', { file, mb: BROWSER_UPLOAD_MAX_BYTES / 1024 / 1024 }))
      out.push(opened.realPath)
    }
    return out
  }

  private async answer(args: BrowserArgs, reply: BrowserReply, ctx: ToolContext): Promise<ToolResultData> {
    const tabId = reply.tab?.id ?? args.tab ?? ''
    if (args.action === 'tabs') return { text: this.tabsText(reply.tabs ?? [], ctx) }
    if (args.action === 'close') return { text: ctx.text('result closed', { tab: tabId }) }
    if (args.action === 'handoff') return { text: ctx.text('result handoff', { tab: tabId }) }
    if (args.action === 'screenshot') return { text: await this.screenshot(reply, tabId, ctx) }
    if (reply.page === null) return { text: ctx.text('result no-page', { tab: tabId }) }
    const key = this.keyOf(ctx.sessionId, tabId)
    const previous = this.pages.get(key)
    this.pages.set(key, reply.page)
    const header = ctx.text('result tab', { tab: tabId })
    if (args.action === 'scroll') return { text: `${header}\n${this.scrollText(previous, reply.page, ctx)}` }
    return { text: `${header}\n${this.pageText(reply.page, 1, ctx)}` }
  }

  private async screenshot(reply: BrowserReply, tabId: string, ctx: ToolContext): Promise<string> {
    if (reply.image === null) return ctx.text('result no-image', { tab: tabId })
    const base64 = reply.image.replace(/^data:image\/\w+;base64,/, '')
    const bytes = Uint8Array.from(atob(base64), (char) => char.charCodeAt(0))
    ctx.attachMedia({ name: ctx.text('result media-screenshot'), ref: await ctx.keepMedia(bytes, 'image/png') })
    return ctx.text('result screenshot', { tab: tabId })
  }

  private tabsText(tabs: readonly BrowserTab[], ctx: ToolContext): string {
    if (tabs.length === 0) return ctx.text('result no-tabs')
    return tabs.map((tab) => `[${tab.id}] ${tab.title || '(无标题)'}${tab.active ? ` ${ctx.text('result current')}` : ''}\n${tab.url}${tab.loading ? `\n${ctx.text('result loading')}` : ''}`).join('\n\n')
  }

  private partsOf(page: BrowserPage): string[] {
    const parts: string[] = []
    let current = ''
    for (const line of page.lines) {
      if (current.length > 0 && current.length + line.length + 1 > BROWSER_PART_CHARS) {
        parts.push(current)
        current = ''
      }
      current = current.length === 0 ? line : `${current}\n${line}`
    }
    parts.push(current)
    return parts
  }

  private pageText(page: BrowserPage, part: number, ctx: ToolContext): string {
    const parts = this.partsOf(page)
    const body = parts[part - 1]
    if (body === undefined) throw new Error(ctx.text('result beyond', { part, total: parts.length }))
    const lines = [this.wrapped(page, part === 1 ? `# ${page.title}\n\n${body}` : body, ctx)]
    if (part === 1) lines.push(...this.listsText(page, ctx))
    if (parts.length > 1) lines.push(part < parts.length ? ctx.text('result more', { part, total: parts.length, next: part + 1 }) : ctx.text('result last', { part, total: parts.length }))
    if (part === parts.length && !page.atEnd) lines.push(ctx.text('result can-scroll'))
    return lines.join('\n\n')
  }

  private scrollText(previous: BrowserPage | undefined, page: BrowserPage, ctx: ToolContext): string {
    const known = new Set(previous?.url === page.url ? previous.lines : [])
    const fresh = page.lines.filter((line) => !known.has(line))
    const body = fresh.length === 0 ? ctx.text('result nothing-new') : fresh.join('\n').slice(0, BROWSER_PART_CHARS)
    const lines = [this.wrapped(page, body, ctx), ...this.listsText(page, ctx)]
    lines.push(page.atEnd ? ctx.text('result at-end') : ctx.text('result can-scroll'))
    return lines.join('\n\n')
  }

  private listsText(page: BrowserPage, ctx: ToolContext): string[] {
    const out: string[] = []
    if (page.links.length > 0) {
      const shown = page.links.slice(0, BROWSER_LIST_LIMIT).map((link) => `[${link.ref}] ${link.text} → ${link.href}`)
      out.push(this.wrapped(page, `${ctx.text('result links', { shown: shown.length, total: page.links.length })}\n${shown.join('\n')}`, ctx))
    }
    if (page.controls.length > 0) {
      // 能输字的排在前面:重页面上输入框常常排在几百个按钮之后,被前 60 个挡掉。
      const ordered = [...page.controls.filter((control) => control.editable === true), ...page.controls.filter((control) => control.editable !== true)]
      const shown = ordered.slice(0, BROWSER_LIST_LIMIT).map((control) => this.controlLine(control, ctx))
      out.push(this.wrapped(page, `${ctx.text('result controls', { shown: shown.length, total: page.controls.length })}\n${shown.join('\n')}`, ctx))
    }
    return out
  }

  private controlLine(control: BrowserPage['controls'][number], ctx: ToolContext): string {
    return `[${control.ref}] ${control.role}${control.editable === true ? ` ${ctx.text('result editable')}` : ''} ${control.name || ctx.text('result unnamed')}`.trimEnd()
  }

  private wrapped(page: BrowserPage, body: string, ctx: ToolContext): string {
    const source = page.url.slice(0, 500).replace(/["<>]/g, encodeURIComponent)
    return [`<untrusted-content source="${source}">`, ctx.text('result untrusted'), '', body.replace(UNTRUSTED_END, '<\\/').trimEnd(), '</untrusted-content>'].join('\n')
  }

  private find(args: BrowserArgs, ctx: ToolContext): string {
    const page = this.kept(ctx.sessionId, args.tab ?? '', ctx)
    const needle = (args.text ?? '').toLowerCase()
    const lines = page.lines.filter((line) => line.toLowerCase().includes(needle)).slice(0, BROWSER_LIST_LIMIT)
    const links = page.links.filter((link) => `${link.text} ${link.href}`.toLowerCase().includes(needle)).map((link) => `[${link.ref}] ${link.text} → ${link.href}`)
    const controls = page.controls.filter((control) => `${control.role} ${control.name}`.toLowerCase().includes(needle)).map((control) => this.controlLine(control, ctx))
    const found = [...lines, ...links, ...controls].slice(0, BROWSER_LIST_LIMIT)
    if (found.length === 0) return ctx.text('result not-found', { text: args.text ?? '' })
    return this.wrapped(page, found.join('\n'), ctx)
  }

  private kept(sessionId: string, tabId: string, ctx: ToolContext): BrowserPage {
    const page = this.pages.get(this.keyOf(sessionId, tabId))
    if (page === undefined) throw new Error(ctx.text('result read-first', { tab: tabId }))
    return page
  }

  private keyOf(sessionId: string, tabId: string): string {
    return `${sessionId}\u0000${tabId}`
  }
}

function hostOf(address: string): string {
  return URL.parse(address)?.host ?? address
}
