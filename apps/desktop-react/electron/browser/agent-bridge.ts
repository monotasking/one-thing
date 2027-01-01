/**
 * agent 浏览器在桌面主进程这一侧的应答方(新后端的 `browser` 扩展,契约 `@onething/contract/browser`)。
 *
 * 主进程以一台客户端的身份连 backend-next:`hello` 报到、订 `GET /api/stream` 上的 `browser.requested`,
 * 在内置浏览器的标签页上做完一步,再 `report` 回执。流断了就隔一会儿重连、重新报到。
 * 与用户共用同一组标签(12-31 用户拍定「不区分」):用户看得到的每一格 agent 都看得到、操作得了,agent 开的新标签
 * 照用户新开标签的规矩落在当前身份里(登录状态与用户同一份),开在用户眼前。
 * 用户在标签页里动鼠标键盘时 agent 不停(12-31 用户拍定);「替用户出声的每次问」照旧,在新后端的 `browser-sensitive.ts`。
 *
 * 零 electron import:标签页的操作经 `AgentTabOps` 注入(真实现在 `index.ts`),后端经 `AgentBridgeLink` 注入
 * (真实现是 `./agent-link.ts`),所以收发与判词在 vitest 里量得到。
 */

import {
  AGENT_SCROLL_SETTLE_MS, CLICK_LANDED_SCRIPT, READ_PAGE_SCRIPT,
  focusScript, inspectScript, inspectedFrom, pageFrom, prepareClickScript, scriptClickScript, scriptTypeScript, scrollScript, selectScript, valueScript,
  type BrowserElement, type BrowserPage,
} from './agent-page.js'
import { chordOf, editCommandOf, type KeyChord } from './agent-keys.js'
import type { AgentUploadOutcome } from './agent-upload.js'
import type { AgentFetched, AgentFetchOutcome } from './agent-render.js'
import type { AgentEditCommand } from './tab.js'
import type { AgentStreamFrame } from './agent-link.js'

/**
 * 旧的 agent 身份名(分区 `persist:browser-agent`)。12-31 起 agent 不再自己开在这一格,这里留着名字只为认出
 * 从前开的那几格(它们照旧是普通标签,用户与 agent 都看得到),那个分区的登录状态也原样留着、不删。
 */
export const BROWSER_AGENT_PROFILE = 'agent'

/** 下面三个形状逐格对着 `packages/contract/browser.ts`(`browserTabSchema` / `browserRequestSchema` / `browserReplySchema`)。 */
export interface BrowserTab {
  readonly id: string
  readonly url: string
  readonly title: string
  readonly loading: boolean
  readonly active: boolean
}

export interface BrowserRequest {
  readonly requestId: string
  readonly clientId: string
  readonly sessionId: string
  readonly op: 'tabs' | 'open' | 'navigate' | 'back' | 'read' | 'scroll' | 'screenshot' | 'handoff' | 'close' | 'inspect' | 'click' | 'type' | 'select' | 'key' | 'upload' | 'fetch'
  readonly tabId: string | null
  readonly url: string | null
  readonly direction: 'down' | 'up' | null
  readonly ref: string | null
  readonly text: string | null
  readonly replace: boolean | null
  readonly submit: boolean | null
  readonly keys: string | null
  /** upload 的文件(绝对路径);旧后端不带这一格。 */
  readonly files?: string[] | null
}

export interface BrowserReply {
  readonly tab: BrowserTab | null
  readonly element: BrowserElement | null
  readonly tabs: BrowserTab[] | null
  readonly page: BrowserPage | null
  readonly image: string | null
  readonly problem: string | null
  /** 只有 `fetch` 答这一格(第三期)。 */
  readonly fetched?: AgentFetched | null
}

export const AGENT_LOAD_WAIT_MS = 20_000
export const AGENT_LOAD_POLL_MS = 200
export const AGENT_LOAD_GRACE_MS = 300
export const AGENT_RECONNECT_MS: readonly number[] = [500, 1_000, 2_000, 4_000, 8_000]
/** 点击 / 输入之后等页面反应的时长,再看它是不是开始加载新页。 */
export const AGENT_ACT_SETTLE_MS = 800
/** 真鼠标事件发出去之后,隔这么久再问页面「点到了没有」。 */
export const AGENT_CLICK_PROBE_MS = 150

export interface AgentTabFacts {
  readonly id: string
  readonly url: string
  readonly title: string
  readonly loading: boolean
  readonly profile: string
  /** 用户此刻在看的那一格。 */
  readonly active: boolean
  readonly error?: string
}

export interface AgentTabOps {
  list(): AgentTabFacts[]
  get(tabId: string): AgentTabFacts | undefined
  /**
   * 照用户新开标签的规矩开(当前身份),不指定身份。`sessionId` 是哪条会话的 agent 开的:
   * 界面把这一格放进那条会话自己的标签里(第二期 ④)。
   */
  open(url: string, sessionId: string): AgentTabFacts
  navigate(tabId: string, url: string): void
  back(tabId: string): void
  close(tabId: string): void
  activate(tabId: string): void
  materialize(tabId: string): void
  evaluate(tabId: string, code: string): Promise<{ readonly ok: true; readonly value: unknown } | { readonly ok: false }>
  capture(tabId: string): Promise<string | undefined>
  /** 在页面 CSS 像素坐标上点一下(主进程按缩放比换算,发可信的鼠标事件)。 */
  click(tabId: string, x: number, y: number): void
  /** 往焦点处插入文字(`webContents.insertText`)。 */
  insertText(tabId: string, text: string): Promise<void>
  /** 按一次键(keyDown、需要时 char、keyUp)。 */
  key(tabId: string, chord: KeyChord): void
  /** 这一格有没有在用户屏幕上露过脸。测试替身可以不实现(当作露过)。 */
  wasShown?(tabId: string): boolean
  /** 用户此刻看得见这一格吗(视图可见且没被盖住)。不实现 = 当作看不见。 */
  visible?(tabId: string): boolean
  /**
   * agent 又用上了一格已经开着的网页(换地址、后退、交给用户):告诉界面把它翻到眼前
   * (2027-01-01:「始终让用户可见」)。不实现 = 这台桌面不翻。
   */
  reveal?(tabId: string, sessionId: string): void
  /** 浏览器自己的编辑命令(复制、粘贴、全选……)。答有没有发出去;不实现 = 照普通按键发。 */
  edit?(tabId: string, command: AgentEditCommand): boolean
  /** 把本地文件交给网页(`agent-upload.ts`)。不实现 = 这台桌面不会传文件。 */
  upload?(tabId: string, ref: string, files: readonly string[]): Promise<AgentUploadOutcome>
  /**
   * 第三期:替 web_fetch 在一块看不见、不进标签栏、不带登录状态的页面里跑完脚本抓一页(`agent-render.ts`)。
   * 不是标签操作,放在这里只因为它经同一条请求 / 回执的线。不实现 = 这台桌面不替 web_fetch 抓。
   */
  fetchPage?(url: string): Promise<AgentFetchOutcome>
}

/**
 * 一条会话里 agent 开着的格最多几格(12-31 标签整理第二期 ③;2027-01-01 改判据)。再开一格就关掉
 * 最早那一格**用户此刻没在看的** —— 一次调研开十几页不会把右架堆满。
 *
 * 从前的判据是「用户还没看过的」:那时 agent 的网页开在后台,看没看过分得清。2027-01-01 起它一开
 * 就摆在眼前,每一格都「看过」,旧判据等于没有上限;所以改成数 agent 开着的全部,只放过正在眼前的。
 */
export const AGENT_UNSEEN_TAB_LIMIT = 5

export interface AgentBridgeLink {
  call(contractId: string, name: string, input: unknown): Promise<unknown>
  stream(options: { signal?: AbortSignal }): AsyncGenerator<AgentStreamFrame>
}

export interface AgentBridgeLog {
  info(message: string, fields?: Record<string, unknown>): void
  warn(message: string, fields?: Record<string, unknown>, error?: unknown): void
}

export interface AgentBridgeDeps {
  readonly link: AgentBridgeLink
  readonly ops: AgentTabOps
  readonly log: AgentBridgeLog
  readonly clientId: string
  readonly name?: string
  readonly sleep?: (ms: number) => Promise<void>
  readonly now?: () => number
}

type Problem = 'no-tab' | 'blocked' | 'load-failed' | 'timeout' | 'no-view' | 'stale-ref' | 'covered' | 'no-option' | 'no-effect' | 'bad-key' | 'payment' | 'no-chooser' | 'upload-failed' | 'bad-url'

class AgentProblem extends Error {
  constructor(readonly problem: Problem) {
    super(problem)
  }
}

const EMPTY_REPLY: BrowserReply = { tab: null, element: null, tabs: null, page: null, image: null, problem: null }

const realSleep = (ms: number): Promise<void> => new Promise(resolve => { setTimeout(resolve, ms) })

export class AgentBrowserBridge {
  readonly #deps: AgentBridgeDeps
  readonly #sleep: (ms: number) => Promise<void>
  readonly #now: () => number
  #abort: AbortController | undefined
  #stopped = false
  #queue: Promise<void> = Promise.resolve()

  /** 每条会话里 agent 开过的格,按开的先后。 */
  readonly #openedBy = new Map<string, string[]>()

  /** 这条会话里 agent 开着的格到了上限 → 关掉最早那几格用户此刻没在看的,给新的一格腾位置。 */
  #trimUnseen(sessionId: string): void {
    const { ops } = this.#deps
    const alive = (this.#openedBy.get(sessionId) ?? []).filter(id => ops.get(id) !== undefined)
    const closable = alive.filter(id => !(ops.visible?.(id) ?? false))
    const drop = closable.slice(0, Math.max(0, alive.length - AGENT_UNSEEN_TAB_LIMIT + 1))
    for (const id of drop) ops.close(id)
    this.#openedBy.set(sessionId, alive.filter(id => !drop.includes(id)))
    if (drop.length > 0) this.#deps.log.info('agent browser closed unseen tabs', { sessionId, closed: drop.length })
  }

  constructor(deps: AgentBridgeDeps) {
    this.#deps = deps
    this.#sleep = deps.sleep ?? realSleep
    this.#now = deps.now ?? Date.now
  }

  start(): void {
    void this.#loop()
  }

  async stop(): Promise<void> {
    if (this.#stopped) return
    this.#stopped = true
    this.#abort?.abort()
    await this.#deps.link.call('browser', 'bye', { clientId: this.#deps.clientId }).catch(() => undefined)
  }

  async #loop(): Promise<void> {
    let attempt = 0
    while (!this.#stopped) {
      const abort = new AbortController()
      this.#abort = abort
      try {
        await this.#deps.link.call('browser', 'hello', { clientId: this.#deps.clientId, name: this.#deps.name ?? 'desktop' })
        attempt = 0
        for await (const frame of this.#deps.link.stream({ signal: abort.signal })) {
          if (this.#stopped) return
          if (frame.kind === 'ready') {
            await this.#deps.link.call('browser', 'hello', { clientId: this.#deps.clientId, name: this.#deps.name ?? 'desktop' })
            continue
          }
          if (frame.kind !== 'signal' || frame.name !== 'browser.requested') continue
          const request = frame.payload as BrowserRequest
          if (request.clientId !== this.#deps.clientId) continue
          // 替 web_fetch 抓页不碰标签,不排在标签操作的队里(一页要等十几秒,不该挡住 agent 在标签上的下一步)。
          if (request.op === 'fetch') {
            void this.#answer(request)
            continue
          }
          this.#queue = this.#queue.then(() => this.#answer(request))
        }
      } catch (error) {
        if (this.#stopped) return
        this.#deps.log.warn('agent browser stream dropped', { attempt }, error)
      }
      const wait = AGENT_RECONNECT_MS[Math.min(attempt, AGENT_RECONNECT_MS.length - 1)] ?? 8_000
      attempt += 1
      await this.#sleep(wait)
    }
  }

  async #answer(request: BrowserRequest): Promise<void> {
    let reply: BrowserReply
    try {
      reply = await this.handle(request)
    } catch (error) {
      reply = { ...EMPTY_REPLY, problem: error instanceof AgentProblem ? error.problem : 'load-failed' }
      if (!(error instanceof AgentProblem)) this.#deps.log.warn('agent browser step failed', { op: request.op }, error)
    }
    await this.#deps.link.call('browser', 'report', { clientId: this.#deps.clientId, requestId: request.requestId, ...reply }).catch((error: unknown) => {
      this.#deps.log.warn('agent browser report failed', { requestId: request.requestId }, error)
    })
  }

  async handle(request: BrowserRequest): Promise<BrowserReply> {
    const { ops } = this.#deps
    switch (request.op) {
      case 'tabs':
        return { ...EMPTY_REPLY, tabs: ops.list().map(tabOf) }
      case 'open': {
        this.#trimUnseen(request.sessionId)
        const opened = ops.open(request.url ?? 'about:blank', request.sessionId)
        this.#openedBy.set(request.sessionId, [...(this.#openedBy.get(request.sessionId) ?? []), opened.id])
        ops.activate(opened.id)
        return this.#loaded(opened.id)
      }
      case 'navigate': {
        const tabId = this.#agentTab(request.tabId).id
        ops.navigate(tabId, request.url ?? '')
        ops.activate(tabId)
        ops.reveal?.(tabId, request.sessionId)
        return this.#loaded(tabId)
      }
      case 'back': {
        const tabId = this.#agentTab(request.tabId).id
        ops.back(tabId)
        ops.reveal?.(tabId, request.sessionId)
        return this.#loaded(tabId)
      }
      case 'read': {
        const tabId = this.#agentTab(request.tabId).id
        return this.#loaded(tabId)
      }
      case 'scroll': {
        const tabId = this.#agentTab(request.tabId).id
        const scrolled = await ops.evaluate(tabId, scrollScript(request.direction ?? 'down'))
        if (!scrolled.ok) throw new AgentProblem('no-view')
        await this.#sleep(AGENT_SCROLL_SETTLE_MS)
        return { ...EMPTY_REPLY, tab: tabOf(this.#agentTab(tabId)), page: await this.#page(tabId) }
      }
      case 'screenshot': {
        const tabId = this.#agentTab(request.tabId).id
        const image = await ops.capture(tabId)
        return { ...EMPTY_REPLY, tab: tabOf(this.#agentTab(tabId)), image: image ?? null }
      }
      case 'handoff': {
        const tab = this.#agentTab(request.tabId)
        ops.activate(tab.id)
        ops.reveal?.(tab.id, request.sessionId)
        return { ...EMPTY_REPLY, tab: tabOf(tab) }
      }
      case 'close': {
        const tab = this.#agentTab(request.tabId)
        ops.close(tab.id)
        return { ...EMPTY_REPLY, tab: tabOf(tab) }
      }
      case 'inspect': {
        const tab = this.#actable(request.tabId)
        let read = await ops.evaluate(tab.id, inspectScript(request.ref))
        if (!read.ok) {
          // 这一格还没建视图(没打开过,或者休眠了):先照 read 那样建出来、等加载完再看。休眠过的页面编号没了,会答 stale-ref。
          await this.#loaded(tab.id)
          read = await ops.evaluate(tab.id, inspectScript(request.ref))
        }
        if (!read.ok) throw new AgentProblem('no-view')
        const inspected = inspectedFrom(read.value)
        if (inspected === null) throw new AgentProblem('no-view')
        if (inspected.missing) throw new AgentProblem('stale-ref')
        if (inspected.element === null && inspected.paymentPage) throw new AgentProblem('payment')
        return { ...EMPTY_REPLY, tab: tabOf(tab), element: inspected.element }
      }
      case 'click': {
        const tab = this.#actable(request.tabId)
        await this.#click(tab, this.#ref(request))
        return this.#afterAct(tab.id)
      }
      case 'type': {
        const tab = this.#actable(request.tabId)
        await this.#type(tab, this.#ref(request), request.text ?? '', request.replace !== false)
        if (request.submit === true) this.#press(tab.id, 'Enter')
        return this.#afterAct(tab.id)
      }
      case 'select': {
        const tab = this.#actable(request.tabId)
        const chosen = await this.#run(tab.id, selectScript(this.#ref(request), request.text ?? ''))
        if (chosen.noOption === true) throw new AgentProblem('no-option')
        if (chosen.notSelect === true) throw new AgentProblem('no-effect')
        return this.#afterAct(tab.id)
      }
      case 'upload': {
        const tab = this.#actable(request.tabId)
        if (ops.upload === undefined) throw new AgentProblem('upload-failed')
        const files = request.files ?? []
        if (files.length === 0) throw new AgentProblem('upload-failed')
        const outcome = await ops.upload(tab.id, this.#ref(request), files)
        if (outcome !== 'ok') throw new AgentProblem(outcome)
        this.#deps.log.info('agent browser uploaded files', { tabId: tab.id, files: files.length })
        return this.#afterAct(tab.id)
      }
      case 'fetch': {
        if (ops.fetchPage === undefined) throw new AgentProblem('load-failed')
        const outcome = await ops.fetchPage(request.url ?? '')
        if (outcome.kind === 'problem') throw new AgentProblem(outcome.problem)
        return { ...EMPTY_REPLY, fetched: outcome.page }
      }
      case 'key': {
        const tab = this.#actable(request.tabId)
        if (chordOf(request.keys ?? '') === null) throw new AgentProblem('bad-key')
        if (request.ref !== null) {
          const focused = await this.#run(tab.id, focusScript(request.ref, false))
          if (focused.unfocused === true) throw new AgentProblem('no-effect')
        }
        this.#press(tab.id, request.keys ?? '')
        return this.#afterAct(tab.id)
      }
    }
  }

  /** 会改页面的动作的门:那一格还在就行(用户同时在动鼠标键盘也不停,12-31 用户拍定)。 */
  #actable(tabId: string | null): AgentTabFacts {
    return this.#agentTab(tabId)
  }

  #ref(request: BrowserRequest): string {
    if (request.ref === null) throw new AgentProblem('stale-ref')
    return request.ref
  }

  /** 跑一段第二期的页内脚本;页面上下文没了答 no-view,按编号找不到答 stale-ref。 */
  async #run(tabId: string, code: string): Promise<Record<string, unknown>> {
    const read = await this.#deps.ops.evaluate(tabId, code)
    if (!read.ok) throw new AgentProblem('no-view')
    if (typeof read.value !== 'object' || read.value === null) throw new AgentProblem('no-view')
    const value = read.value as Record<string, unknown>
    if (value.missing === true) throw new AgentProblem('stale-ref')
    return value
  }

  /**
   * 先发真鼠标事件(网站看到的是可信点击);页面里挂的探针说没点到、而且页面也没开始换页,才退回页内 `el.click()`。
   * 真鼠标事件要窗口有焦点才发得进去(Electron 的说明),用户切到别的 app 时多半走的是兜底那条路。
   */
  async #click(tab: AgentTabFacts, ref: string): Promise<void> {
    const prepared = await this.#run(tab.id, prepareClickScript(ref))
    if (prepared.covered === true) throw new AgentProblem('covered')
    if (prepared.hidden === true) throw new AgentProblem('no-effect')
    const x = typeof prepared.x === 'number' ? prepared.x : NaN
    const y = typeof prepared.y === 'number' ? prepared.y : NaN
    if (!Number.isFinite(x) || !Number.isFinite(y)) throw new AgentProblem('no-view')
    this.#deps.ops.click(tab.id, x, y)
    await this.#sleep(AGENT_CLICK_PROBE_MS)
    const now = this.#deps.ops.get(tab.id)
    if (!now || now.loading || now.url !== tab.url) return
    const landed = await this.#deps.ops.evaluate(tab.id, CLICK_LANDED_SCRIPT)
    if (!landed.ok || landed.value === true) return
    this.#deps.log.info('agent browser click fell back to script', { tabId: tab.id })
    await this.#run(tab.id, scriptClickScript(ref))
  }

  /** 先聚焦(replace 时全选原有内容),再 `insertText`;值一点没变才退回页内脚本写值。 */
  async #type(tab: AgentTabFacts, ref: string, text: string, replace: boolean): Promise<void> {
    const focused = await this.#run(tab.id, focusScript(ref, replace))
    if (focused.unfocused === true) throw new AgentProblem('no-effect')
    const before = typeof focused.value === 'string' ? focused.value : ''
    if (text === '') {
      if (replace && before !== '') this.#press(tab.id, 'Backspace')
      return
    }
    await this.#deps.ops.insertText(tab.id, text)
    if (await this.#landed(tab.id, ref, before, text, replace)) return
    this.#deps.log.info('agent browser typing fell back to script', { tabId: tab.id })
    await this.#run(tab.id, scriptTypeScript(ref, text, replace))
    // 兜底写完再核对一次:从前兜底之后不看,可编辑的外壳里真编辑区在里面一层时会假报成功。
    if (await this.#landed(tab.id, ref, before, text, replace)) return
    this.#deps.log.info('agent browser typing had no effect', { tabId: tab.id })
    throw new AgentProblem('no-effect')
  }

  /** 输入生效了没有:值变了;或者是替换、而替换后的值就是要输的字(原来就一样的那种)。 */
  async #landed(tabId: string, ref: string, before: string, text: string, replace: boolean): Promise<boolean> {
    const after = await this.#run(tabId, valueScript(ref))
    const value = typeof after.value === 'string' ? after.value : ''
    if (value !== before) return true
    return replace && flat(value) === flat(text)
  }

  #press(tabId: string, keys: string): void {
    const chord = chordOf(keys)
    if (chord === null) throw new AgentProblem('bad-key')
    // ⌘C / ⌘V / ⌘A 这一族在 Mac 上要经编辑菜单才生效,合成的按键不经过它;改调浏览器自己的命令。
    const command = editCommandOf(chord)
    if (command !== null && this.#deps.ops.edit?.(tabId, command) === true) return
    this.#deps.ops.key(tabId, chord)
  }

  /** 动作之后:等一会儿;开始换页就照 open 那样等加载完;然后读页面交回。 */
  async #afterAct(tabId: string): Promise<BrowserReply> {
    await this.#sleep(AGENT_ACT_SETTLE_MS)
    const tab = this.#agentTab(tabId)
    if (tab.loading) return this.#loaded(tabId)
    return { ...EMPTY_REPLY, tab: tabOf(tab), page: await this.#page(tabId) }
  }

  #agentTab(tabId: string | null): AgentTabFacts {
    const tab = tabId === null ? undefined : this.#deps.ops.get(tabId)
    if (!tab) throw new AgentProblem('no-tab')
    return tab
  }

  async #loaded(tabId: string): Promise<BrowserReply> {
    this.#deps.ops.materialize(tabId)
    await this.#sleep(AGENT_LOAD_GRACE_MS)
    const deadline = this.#now() + AGENT_LOAD_WAIT_MS
    let tab = this.#agentTab(tabId)
    while (tab.loading && this.#now() < deadline) {
      await this.#sleep(AGENT_LOAD_POLL_MS)
      tab = this.#agentTab(tabId)
    }
    if (tab.error !== undefined) throw new AgentProblem(tab.error.startsWith('Blocked navigation') ? 'blocked' : 'load-failed')
    const page = await this.#page(tabId).catch((error: unknown) => {
      if (tab.loading && error instanceof AgentProblem) throw new AgentProblem('timeout')
      throw error
    })
    return { ...EMPTY_REPLY, tab: tabOf(this.#agentTab(tabId)), page }
  }

  async #page(tabId: string): Promise<NonNullable<BrowserReply['page']>> {
    const read = await this.#deps.ops.evaluate(tabId, READ_PAGE_SCRIPT)
    if (!read.ok) throw new AgentProblem('no-view')
    const page = pageFrom(read.value)
    if (page === null) throw new AgentProblem('no-view')
    return page
  }
}

function flat(text: string): string {
  return text.replace(/\s+/g, ' ').trim()
}

function tabOf(tab: AgentTabFacts): BrowserTab {
  return { id: tab.id, url: tab.url, title: tab.title, loading: tab.loading, active: tab.active }
}
