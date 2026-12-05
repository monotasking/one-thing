import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { act, render, waitFor } from '@testing-library/react'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { ChatStream } from '../ChatStream'
import { configureChatPort, type ChatPort } from '../../data/chat-port'
import { useChatSource } from '../../data/chat-source'
import { useExposeStore } from '../../expose/store'
import { useStageStore } from '../../stage/store'

/**
 * 节奏换轨(08-31 阅读体验四件套 · 交付一)的两条门。
 *
 * ① **结构不变式**:换轨换的是「两件东西之间隔多远」,**不是**「哪件东西排在哪」。
 *    所以这里钉的是一条混排消息(正文 → 工具卡 → 正文 → 工具组 → 正文)在消息框
 *    里的**直接子项序列** —— 标签名 + 身份属性,逐项相同。基线是撤 gap **之前**
 *    跑出来的那一份:任何让工具卡换位置、被套进别的层、或归属到另一条消息的改动,
 *    这条当场红。
 * ② **节奏表契约**:`.row` 上不许再有 gap(它是「一律 16」的产地),而那张
 *    「gap(前,后) = max(前的下缘, 后的上缘)」的邻接表必须逐条在场。这一条读的是
 *    CSS 文本 —— jsdom 不排版,量不出真实间距(那是真机门 gate:chat 的活)。
 */

const T0 = 1_700_000_000_000
const SESSION = 's-rhythm'

type Ledger = { seq: number; time: number; type: string; data: unknown }

const created = (seq: number): Ledger => ({
  seq,
  time: T0,
  type: 'session/created',
  data: { sessionId: SESSION },
})
const userMessage = (seq: number, id: string, content: string): Ledger => ({
  seq,
  time: T0,
  type: 'user/message',
  data: { message: { id, role: 'user', content, timestamp: T0 } },
})
const runStart = (seq: number, runId: string, assistantMessageId: string): Ledger => ({
  seq,
  time: T0,
  type: 'run/start',
  data: { runId, kind: 'chat', assistantMessageId, timestamp: T0 },
})
const chunks = (
  seq: number,
  runId: string,
  messageId: string,
  partIndex: number,
  kind: 'text' | 'reasoning',
  text: string[],
): Ledger => ({
  seq,
  time: T0,
  type: 'assistant/chunks',
  data: {
    runId,
    requestIndex: 0,
    messageId,
    partIndex,
    kind,
    time0: T0,
    dt: text.map((_, i) => i),
    text,
  },
})
const toolCall = (seq: number, runId: string, messageId: string, callId: string, name: string): Ledger => ({
  seq,
  time: T0,
  type: 'tool/call',
  data: { runId, messageId, callId, name, argumentsRaw: '{}' },
})
const toolResult = (seq: number, runId: string, callId: string): Ledger => ({
  seq,
  time: T0,
  type: 'tool/result',
  data: { runId, callId, isError: false, resultPreview: '读到了', result: { text: '读到了' } },
})

function port(ledger: Ledger[]): ChatPort {
  return {
    ready: async () => undefined,
    /*
     * 页那条路在这只假端口上**说不**(工单 5 ③)—— 于是这一台退回整份账本,
     * 也就是这些用例本来就在测的那条路。假端口给一份空页会把树画成空的,
     * 那是造事实;说不才是它此刻的真话。
     */
    readPage: () => Promise.reject(new Error('no page in this fake port')),
    readToolResult: () => Promise.resolve(undefined),
    listRaw: async () => ({ events: [...ledger] as never }),
    readBlob: async () => ({}),
    onSessionEvent: () => () => undefined,
    onSessionStream: () => () => undefined,
    sendMessage: async () => ({ success: true }),
    abort: async () => ({ success: true }),
    retryMessage: async () => ({ success: true }),
    listPendingPermissions: async () => ({ success: true, pending: [] }),
    respondPermission: async () => ({ success: true }),
  }
}

/**
 * 一条**混排**消息:正文(含标题 / 列表 / 代码围栏)、思考段、单个工具卡、
 * 同名工具连开三次(会被折叠器归成工具组)、再一段正文。
 * 素材经真的数据源进来 —— 这条门证的是屏幕上那棵树,不是某个纯函数的返回值。
 */
const MIXED: Ledger[] = [
  created(1),
  userMessage(2, 'm1', '混排一条'),
  runStart(3, 'r1', 'a1'),
  chunks(4, 'r1', 'a1', 0, 'reasoning', ['先想一下怎么做']),
  chunks(5, 'r1', 'a1', 1, 'text', ['开头一段。\n\n## 二级标题\n\n- 一项\n- 二项\n']),
  toolCall(6, 'r1', 'a1', 'c1', 'read'),
  toolResult(7, 'r1', 'c1'),
  chunks(8, 'r1', 'a1', 2, 'text', ['中间一段。\n\n```ts\nconst a = 1\n```\n']),
  toolCall(9, 'r1', 'a1', 'c2', 'bash'),
  toolResult(10, 'r1', 'c2'),
  toolCall(11, 'r1', 'a1', 'c3', 'bash'),
  toolResult(12, 'r1', 'c3'),
  toolCall(13, 'r1', 'a1', 'c4', 'bash'),
  toolResult(14, 'r1', 'c4'),
  chunks(15, 'r1', 'a1', 3, 'text', ['收尾一段。']),
]

/**
 * 一个直接子项的**身份**:标签名 + 那几个说明「它是什么」的属性。
 * 刻意不含 class(CSS Modules 的 hash 每次构建都可能变,那不是结构)。
 */
function identify(el: Element): string {
  const marks = ['data-block-kind', 'data-tool-card', 'data-working-group', 'data-turn-fold-end', 'data-research-id', 'data-testid']
  const bits = marks.flatMap((name) => {
    const value = el.getAttribute(name)
    return value === null ? [] : [value === '' ? name : `${name}=${value}`]
  })
  return `${el.tagName.toLowerCase()}${bits.length ? `[${bits.join(' ')}]` : ''}`
}

/** 单卡形:一段正文 + 一次收场的工具调用。工具卡在这一形里是**独立一张卡**,不成组。 */
const SIMPLE: Ledger[] = [
  created(1),
  userMessage(2, 'm1', '读一下'),
  runStart(3, 'r1', 'a1'),
  chunks(4, 'r1', 'a1', 0, 'text', ['这就去读。']),
  toolCall(5, 'r1', 'a1', 'c1', 'read'),
  toolResult(6, 'r1', 'c1'),
]

/**
 * 项内嵌块形(08-31 真机报障后补的夹具):一张列表,其中一项里装着一段围栏。
 *
 * 这一形补进来是因为上面两形都没有它,而它正是报障那一形:从前项内只装行内,
 * 围栏被拍平成字面文本(``` ```lua ``` 原样可见)。它在这条门里要钉的是**节奏那一半**
 * —— 修完之后列表仍然是消息框的**一个**直接子项(围栏没有被抬到行一级去,
 * 于是它不吃 `--pr-obj` 那一档物件留白,而是待在项里吃 `--pr-li`)。
 */
const NESTED_IN_LIST: Ledger[] = [
  created(1),
  userMessage(2, 'm1', '项里放段码'),
  runStart(3, 'r1', 'a1'),
  chunks(4, 'r1', 'a1', 0, 'text', ['开头一段。\n\n- 看这段:\n\n  ```lua\n  print(1)\n  ```\n\n- 下一项\n']),
]

async function mountLedger(ledger: Ledger[]) {
  configureChatPort(port(ledger))
  useExposeStore.setState({ currentSessionId: SESSION })
  let view!: ReturnType<typeof render>
  await act(async () => {
    view = render(<ChatStream sessionId={SESSION} />)
  })
  await waitFor(() => expect(useChatSource.getState().status).not.toBe('loading'))
  return view
}

beforeEach(() => {
  useStageStore.setState({ locale: 'zh' })
  useChatSource.getState().reset()
  useExposeStore.setState({ currentSessionId: '' })
})

afterEach(async () => {
  await act(async () => {
    useChatSource.getState().reset()
  })
  configureChatPort(undefined)
})

describe('节奏换轨:只许间距变,不许次序变', () => {
  it('混排消息的直接子项序列与换轨前逐项相同', async () => {
    const { container } = await mountLedger(MIXED)
    const row = container.querySelector('[data-message-id="a1"]')
    expect(row).toBeTruthy()
    const children = Array.from(row!.children).map(identify)
    /*
     * 基线**逐字取自撤 .row gap 之前**的一次真实渲染(2026-08-31)。它记的是
     * 今天这台的排布事实,不是「应该长这样」的主张 —— 所以两处「读起来意外」的
     * 地方也照记不改:
     *  · 三段文本 part 之间**直接相接**(anchor.ts 的 `+=`),于是
     *    `- 二项\n` 后面紧跟的「中间一段。」被 markdown 当成列表项的懒续行,
     *    并进了 <ul> —— 所以这里只有两个 <p> 而不是三个;
     *  · 这条素材的 tool/call 不带 turnIndex,core 的锚点合成因此把四次调用
     *    一起挂在尾部,归成一个工具组。
     * 两条都是**换轨之前**就有的行为。这条门的职责是「换轨没动它们」,
     * 要改这两件事得另开一批(改了这里就得连着改基线,那正是它该被看见的时刻)。
     *
     * ── 基线动过四次,四次都是**有意的排布变化** ──────────────────────────
     * ① 08-31 流式台一定稿:末尾多出光标之后那一行流式读数。
     * ② **2026-09-15 单 B ⑤**:那一行换成 `div[data-testid=chat-chrome]` ——
     *    读数行与幽灵动作行从「两句条件渲染」收成**一格 grid 里的两张脸**
     *    (同格同高,只换 opacity;判词整段在 `message/MessageChrome.tsx`)。
     *    对这张表来说变的只有**那一格叫什么**:它仍然是消息框的直接子项、仍然
     *    什么都不报、仍然吃节奏表的默认档,前面八项一个字没动。
     *    治的是收尾那一帧「两张脸高度不同 → 内容缩一截 → 视口被钳一下」那 12px。
     * ③ **2026-09-20 G 线 P1**:`span[data-testid=chat-streaming]`(那枚流式光标)
     *    从这张表里**没了** —— 它连同读数行一起搬去了整列末尾的尾槽
     *    (`content/message/TailSlot.tsx`)。病历在正本
     *    `docs/stream-geometry-2026-09.md` §0 的 ③:它**独占一行**且条件渲染,
     *    收尾那一帧卸载带走一个行盒,贴着底的页面整屏下移 **23.8px**。
     *    对这张表来说变的只有**少了一项**:节奏表其余每一格一个字没动,而且从此
     *    这条消息的直接子项里**没有一件只在流式期存在**——那正是 §1 的 G4。
     * ④ **2026-11-28 过程区折叠条**:头上的 `div[data-testid=turn-process]`(那一轮
     *    跑了多久 / 过程区收没收)与过程区末尾的零高终点标记 `span` 是**两件新东西**
     *    —— 段本身仍是一个没多、一个没少,次序也没动(判词在
     *    `message/TurnReply.tsx`)。它俩都是消息框的直接子项,因为它俩定的正是那一列
     *    的范围;包一层 div 会把 `.row` 的节奏表当场改掉。
     * ⑤ **2026-11-28 working group 设计 A**:思考段不再进入 UI ——
     *    `div[data-testid=chat-thought]` 从这张表里消失,其余次序不变。
     * 这**正是**上一段说的「该被看见的时刻」—— 它是一次有意的排布变化,不是回归。
     * 两张脸各自在场不在场那一半由 message/__tests__/message-chrome.test.tsx 与
     * message/__tests__/tail-slot.test.tsx 钉。
     */
    expect(children).toEqual([
      'div[data-working-group]',
      'p',
      'h2',
      'ul',
      'section[data-block-kind=code]',
      'p',
      'div[data-tool-card=true]',
      'span[data-turn-fold-end]',
      'div[data-testid=chat-chrome]',
    ])
  })

  it('每一条消息都是一块 typeset 排版区', async () => {
    const { container } = await mountLedger(SIMPLE)
    const rows = [...container.querySelectorAll('[data-message-id]')]
    expect(rows.length).toBeGreaterThan(0)
    for (const row of rows) expect(row.classList.contains('typeset')).toBe(true)
  })

  it('单卡形:正文 → 工具卡,次序与换轨前相同', async () => {
    const { container } = await mountLedger(SIMPLE)
    const row = container.querySelector('[data-message-id="a1"]')!
    expect(Array.from(row.children).map(identify)).toEqual([
      'div[data-working-group]',
      'p',
      'div[data-tool-card=true]',
      'span[data-turn-fold-end]',
      'div[data-testid=chat-chrome]',
    ])
  })

  it('项内嵌块形:列表仍是**一个**直接子项,围栏待在项里没被抬到行一级', async () => {
    const { container } = await mountLedger(NESTED_IN_LIST)
    const row = container.querySelector('[data-message-id="a1"]')!
    expect(Array.from(row.children).map(identify)).toEqual([
      'p',
      'ul',
      'div[data-testid=chat-chrome]',
    ])
    const nested = row.querySelector('li [data-block-kind="code"]')
    expect(nested, '围栏应当画成代码块的壳,且就长在 <li> 里').toBeTruthy()
    expect(row.textContent).not.toContain('```')
  })

  it('折叠条、工具卡、终点标记都是消息框的直接子项,工具卡排在折叠条与终点标记之间', async () => {
    for (const ledger of [MIXED, SIMPLE]) {
      await act(async () => {
        useChatSource.getState().reset()
      })
      const { container } = await mountLedger(ledger)
      const rows = container.querySelectorAll('[data-message-id="a1"]')
      const row = rows[rows.length - 1]
      const group = row.querySelector('[data-working-group]')!
      const end = row.querySelector('[data-turn-fold-end]')!
      const cards = Array.from(row.querySelectorAll('[data-tool-card]'))
      expect(cards.length).toBeGreaterThan(0)
      for (const el of [group, end, ...cards]) expect(el.parentElement).toBe(row)
      for (const card of cards) {
        expect(group.compareDocumentPosition(card) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
        expect(card.compareDocumentPosition(end) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
      }
    }
  })
})

/*
 * 08-31 真机回访:两条列宽的**同源**门。
 *
 * 用户报的是「宽 / 满幅档下输入框与正文不齐」,根因是两条列各读一个 token
 * (正文 --pr-col、Composer --chat-col=720px)。对不齐是必然,不是意外。
 * 这条门读的是 CSS 文本 —— 真的齐不齐由真机门量,这里只钉「它们读的是同一个 token,
 * 而且左右内缩同为 --sp-4」这条前提:前提一破,真机上必然又歪。
 */
describe('正文列与 Composer 列同源', () => {
  const chat = readFileSync(path.resolve(__dirname, '../ChatStream.module.css'), 'utf-8').replace(
    /\/\*[\s\S]*?\*\//g,
    '',
  )
  const composer = readFileSync(
    path.resolve(__dirname, '../../composer/components/Composer.module.css'),
    'utf-8',
  ).replace(/\/\*[\s\S]*?\*\//g, '')

  it('Composer 的 .wrap 与聊天列读同一个 --pr-col', () => {
    expect(composer).toMatch(/\.wrap\s*\{[^}]*max-width:\s*var\(--pr-col\)/)
    expect(chat).toMatch(/\.columnGeometry\s*\{[^}]*max-width:\s*var\(--pr-col\)/)
  })

  it('两条列的左右内缩同为 --sp-4', () => {
    expect(composer).toMatch(/\.wrap\s*\{[^}]*padding:\s*0 var\(--sp-4\)/)
    expect(chat).toMatch(/\.columnGeometry\s*\{[^}]*padding-inline:\s*var\(--sp-4\)/)
  })

  it('--chat-col 已经退役 —— 全仓零消费者', () => {
    const tokens = readFileSync(path.resolve(__dirname, '../../styles/tokens.css'), 'utf-8').replace(
      /\/\*[\s\S]*?\*\//g,
      '',
    )
    expect(tokens).not.toMatch(/--chat-col\s*:/)
    expect(composer).not.toContain('--chat-col')
    expect(chat).not.toContain('--chat-col')
  })
})
