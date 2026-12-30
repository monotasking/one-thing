import type { ToolResultData } from '@onething/contract/stages'
import type { BrowserOp, BrowserPage, BrowserReply, BrowserTab } from '@onething/contract/browser'
import { READS_ANYTHING, Tool, type ToolContext, type ToolTouches } from '@onething/backend-next/extension'
import type { BrowserAsk } from './browser-desk.js'
import { seenTextOf, urlSeenIn } from './browser-sources.js'
import type { FoldedMessage } from '@onething/contract/session-fold'

export const BROWSER_TOOL_TEXT = 'browser-tool.md'

export const BROWSER_NAVIGATE_ACTION = 'browser_navigate'

export const BROWSER_PART_CHARS = 20_000

export const BROWSER_LIST_LIMIT = 60

const ACTIONS = ['tabs', 'open', 'navigate', 'back', 'read', 'scroll', 'find', 'screenshot', 'handoff', 'close'] as const

type BrowserAction = (typeof ACTIONS)[number]

const NEEDS_TAB: ReadonlySet<BrowserAction> = new Set(['navigate', 'back', 'read', 'scroll', 'find', 'screenshot', 'handoff', 'close'])

const UNTRUSTED_END = /<\s*\/\s*(?=untrusted-content)/gi

interface BrowserArgs {
  readonly action: BrowserAction
  readonly tab?: string
  readonly url?: string
  readonly direction?: 'down' | 'up'
  readonly part: number
  readonly text?: string
}

export interface BrowserToolDeps {
  ask(request: BrowserAsk): Promise<BrowserReply>
  hasShell(): boolean
  messages(sessionId: string): Promise<readonly FoldedMessage[]>
  activity(event: { sessionId: string; op: BrowserOp; phase: 'start' | 'done' | 'failed'; tabId: string | null; url: string | null; title: string | null }): void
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
    const text = this.optionalString(args, 'text')
    if (action === 'find' && text === undefined) throw this.argsError('find 要给 text')
    return {
      action,
      part,
      ...(tab !== undefined ? { tab } : {}),
      ...(url !== undefined ? { url } : {}),
      ...(direction !== undefined ? { direction } : {}),
      ...(text !== undefined ? { text } : {}),
    }
  }

  override touches(): Promise<ToolTouches> {
    return Promise.resolve(READS_ANYTHING)
  }

  override callLabel(args: BrowserArgs): string {
    return ['browser', args.action, args.url ?? args.tab ?? ''].join(' ').trim()
  }

  async run(args: BrowserArgs, ctx: ToolContext): Promise<ToolResultData> {
    if (!this.deps.hasShell()) throw new Error(ctx.text('result no-shell'))
    if (args.action === 'find') return { text: this.find(args, ctx) }
    if (args.action === 'read' && args.part > 1) return { text: this.pageText(this.kept(ctx.sessionId, args.tab ?? '', ctx), args.part, ctx) }
    if (args.url !== undefined) await this.permitAddress(args.url, ctx)
    const op: BrowserOp = args.action
    this.deps.activity({ sessionId: ctx.sessionId, op, phase: 'start', tabId: args.tab ?? null, url: args.url ?? null, title: null })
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
      this.deps.activity({ sessionId: ctx.sessionId, op, phase: 'failed', tabId: args.tab ?? null, url: args.url ?? null, title: null })
      throw error
    }
    const tabId = reply.tab?.id ?? args.tab ?? null
    if (reply.problem !== null) {
      this.deps.activity({ sessionId: ctx.sessionId, op, phase: 'failed', tabId, url: reply.tab?.url ?? args.url ?? null, title: reply.tab?.title ?? null })
      throw new Error(ctx.text(`result problem-${reply.problem}`, { tab: tabId ?? '' }))
    }
    this.deps.activity({ sessionId: ctx.sessionId, op, phase: 'done', tabId, url: reply.page?.url ?? reply.tab?.url ?? null, title: reply.page?.title ?? reply.tab?.title ?? null })
    return this.answer(args, reply, ctx)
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
    return tabs.map((tab) => `[${tab.id}] ${tab.title || '(无标题)'}\n${tab.url}${tab.loading ? `\n${ctx.text('result loading')}` : ''}`).join('\n\n')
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
