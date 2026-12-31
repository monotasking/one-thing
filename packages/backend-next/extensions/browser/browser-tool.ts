import type { ToolResultData } from '@onething/contract/stages'
import type { BrowserActOp, BrowserOp, BrowserPage, BrowserReply, BrowserTab } from '@onething/contract/browser'
import { READS_ANYTHING, Tool, type ToolContext, type ToolTouches } from '@onething/backend-next/extension'
import type { BrowserAsk } from './browser-desk.js'
import { seenTextOf, urlSeenIn } from './browser-sources.js'
import { describeAct, judgeBrowserAct } from './browser-sensitive.js'
import type { FoldedMessage } from '@onething/contract/session-fold'

export const BROWSER_TOOL_TEXT = 'browser-tool.md'

export const BROWSER_NAVIGATE_ACTION = 'browser_navigate'

/** 替用户出声的那一档(发帖、评论、私信、点赞、关注、提交):每次问,不带「以后不再问」,YOLO 也问。 */
export const BROWSER_SPEAK_ACTION = 'browser_speak'

export const BROWSER_PART_CHARS = 20_000

export const BROWSER_LIST_LIMIT = 60

const ACTIONS = ['tabs', 'open', 'navigate', 'back', 'read', 'scroll', 'find', 'screenshot', 'click', 'type', 'select', 'key', 'handoff', 'close'] as const

type BrowserAction = (typeof ACTIONS)[number]

const ACTS: ReadonlySet<BrowserAction> = new Set<BrowserActOp>(['click', 'type', 'select', 'key'])

const NEEDS_TAB: ReadonlySet<BrowserAction> = new Set(['navigate', 'back', 'read', 'scroll', 'find', 'screenshot', 'click', 'type', 'select', 'key', 'handoff', 'close'])

const NEEDS_REF: ReadonlySet<BrowserAction> = new Set(['click', 'type', 'select'])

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
}

export interface BrowserToolLease {
  take(sessionId: string): void
}

export interface BrowserToolDeps {
  ask(request: BrowserAsk): Promise<BrowserReply>
  hasShell(): boolean
  messages(sessionId: string): Promise<readonly FoldedMessage[]>
  activity(event: BrowserActivityEvent): void
  readonly lease?: BrowserToolLease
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
    },
    required: ['action'],
  }

  private readonly pages = new Map<string, BrowserPage>()

  constructor(private readonly deps: BrowserToolDeps) {
    super()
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
    }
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
    if (ACTS.has(args.action)) return { text: await this.act(args, ctx) }
    if (args.url !== undefined) await this.permitAddress(args.url, ctx)
    const op: BrowserOp = args.action as BrowserOp
    this.deps.activity({ sessionId: ctx.sessionId, op, phase: 'start', tabId: args.tab ?? null, url: args.url ?? null, title: null, detail: null })
    let reply: BrowserReply
    try {
      reply = await this.deps.ask({
        sessionId: ctx.sessionId,
        op,
        ...(args.tab !== undefined ? { tabId: args.tab } : {}),
        ...(args.url !== undefined ? { url: args.url } : {}),
        ...(args.direction !== undefined ? { direction: args.direction } : {}),
      })
    } catch (error) {
      this.deps.activity({ sessionId: ctx.sessionId, op, phase: 'failed', tabId: args.tab ?? null, url: args.url ?? null, title: null, detail: null })
      throw error
    }
    const tabId = reply.tab?.id ?? args.tab ?? null
    if (reply.problem !== null) {
      this.deps.activity({ sessionId: ctx.sessionId, op, phase: 'failed', tabId, url: reply.tab?.url ?? args.url ?? null, title: reply.tab?.title ?? null, detail: null })
      throw new Error(ctx.text(`result problem-${reply.problem}`, { tab: tabId ?? '' }))
    }
    this.deps.activity({ sessionId: ctx.sessionId, op, phase: 'done', tabId, url: reply.page?.url ?? reply.tab?.url ?? null, title: reply.page?.title ?? reply.tab?.title ?? null, detail: null })
    return this.answer(args, reply, ctx)
  }

  /**
   * 第二期的四个动作。先请桌面 inspect 那个元素(拿现场的事实,不信上一次快照),按元素事实判:
   * 一律拒绝的直接报错;替用户出声的每次出卡问(waivable: false = YOLO 也问、不能记住);
   * 然后请桌面去做,交回做完之后的页面(同一页只交新出现的内容,换了页交整页第一段)。
   */
  private async act(args: BrowserArgs, ctx: ToolContext): Promise<string> {
    const kind = args.action as BrowserActOp
    const tabId = args.tab ?? ''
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
    }
    const verdict = judgeBrowserAct(facts)
    if (verdict.kind === 'refused') throw new Error(ctx.text(`result refused-${verdict.why}`, { tab: tabId, ref: args.ref ?? '' }))
    const what = describeAct(facts)
    const where = hostOf(inspected.tab?.url ?? this.pages.get(this.keyOf(ctx.sessionId, tabId))?.url ?? '')
    if (verdict.kind === 'speaks') {
      await ctx.sys.ask({ kind: BROWSER_SPEAK_ACTION, title: ctx.text('result ask-speak', { where, what, why: verdict.why }), waivable: false })
    }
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
      })
    } catch (error) {
      this.deps.activity({ ...activity, phase: 'failed', url: inspected.tab?.url ?? null, title: inspected.tab?.title ?? null })
      throw error
    }
    if (reply.problem !== null) {
      this.deps.activity({ ...activity, phase: 'failed', url: reply.tab?.url ?? null, title: reply.tab?.title ?? null })
      throw new Error(ctx.text(`result problem-${reply.problem}`, { tab: tabId, ref: args.ref ?? '' }))
    }
    this.deps.activity({ ...activity, phase: 'done', url: reply.page?.url ?? reply.tab?.url ?? null, title: reply.page?.title ?? reply.tab?.title ?? null })
    const header = `${ctx.text('result tab', { tab: tabId })}\n${ctx.text('result did', { what })}`
    if (reply.page === null) return `${header}\n${ctx.text('result no-page', { tab: tabId })}`
    this.pages.set(this.keyOf(ctx.sessionId, tabId), reply.page)
    if (before !== undefined && before.url === reply.page.url) return `${header}\n${this.scrollText(before, reply.page, ctx)}`
    return `${header}\n${ctx.text('result moved', { url: reply.page.url })}\n${this.pageText(reply.page, 1, ctx)}`
  }

  private async permitAddress(url: string, ctx: ToolContext): Promise<void> {
    const seen = seenTextOf(await this.deps.messages(ctx.sessionId))
    if (urlSeenIn(seen, url)) return
    await ctx.sys.ask({ kind: BROWSER_NAVIGATE_ACTION, title: ctx.text('result ask-open-unseen', { url }) })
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
      const shown = page.controls.slice(0, BROWSER_LIST_LIMIT).map((control) => `[${control.ref}] ${control.role} ${control.name}`)
      out.push(this.wrapped(page, `${ctx.text('result controls', { shown: shown.length, total: page.controls.length })}\n${shown.join('\n')}`, ctx))
    }
    return out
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
    const controls = page.controls.filter((control) => `${control.role} ${control.name}`.toLowerCase().includes(needle)).map((control) => `[${control.ref}] ${control.role} ${control.name}`)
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
