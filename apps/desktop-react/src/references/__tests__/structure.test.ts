import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, resolve } from 'node:path'
import { createElement } from 'react'
import { fireEvent, render } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import '..'
import { SegmentsView } from '../../content/user-message'
import { InlineRun } from '../../content/blocks/inline/InlineRun'
import { parseMarkdown } from '../../content/markdown/parse'
import type { InlineNode } from '../../content/model/inline'
import {
  parseToken,
  referenceKindList,
  referenceKindOf,
  referencePickKinds,
  registerReferenceKind,
  resetReferenceKinds,
} from '../registry'
import { projectSegmentsToText, segmentReferenceText } from '../segment'
import { buildPickView } from '../drawer'
import type { ReferenceKind } from '../kind'

/**
 * **骨架守卫**(仓根 CLAUDE.md「加功能不许改骨架」在这条链上的执法)。
 *
 * 三件事:
 *  ① **五处旧枚举点里一个种类名都不许再有** —— 这是这一单的全部意义。判据是
 *     「源码里出现的**引号里的种类 id**」,注释里提旧名字不算(那是病历,该留);
 *  ② 注册表本身:登记 / 重复拒 / 认得出就得画得出 / reset;
 *  ③ **陌生能力演练** —— 测试里现登记一份**设计时没想过**的引用,断言它自动出现
 *     在抽屉、落得了稿、认得出、画得出、点得了,**一个生产文件都不改**。
 *     答不出这一段 = 骨架没抽到位(正本 §3)。
 */

const HERE = dirname(fileURLToPath(import.meta.url))
const SRC = resolve(HERE, '../..')

/**
 * 把注释剥掉再 grep。**病历要留在注释里**(「从前这一格是 `'files' | 'commands'`」
 * 那种句子正是这一单的判词),而门要判的是**代码**里还有没有那几个名字。
 */
function codeOf(relative: string): string {
  const text = readFileSync(resolve(SRC, relative), 'utf8')
  return text
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .split('\n')
    .map((line) => line.replace(/(^|[^:])\/\/.*$/, '$1'))
    .join('\n')
}

/** 今天表上的九种,外加两个已经退役的旧枚举名。 */
const KIND_WORDS = [
  'file',
  'dir',
  'command',
  'skill',
  'plugin',
  'prompt',
  'page',
  'reference',
  'attachment',
  'files',
  'commands',
  'fileRef',
  'dirRef',
  'skillRef',
  'promptRef',
  'linkRef',
]

/** 引号里的那几个字 —— 一个种类 id 字面量。 */
const KIND_LITERAL = new RegExp(`(['"\`])(${KIND_WORDS.join('|')})\\1`, 'g')

describe('① 旧枚举点:核心层不出现任何一种引用的名字', () => {
  it.each([
    ['composer/types.ts', '抽屉的来源那半边收成了「哪个触发字符」'],
    ['composer/usePickDrawer.ts', '候选怎么取、落稿插什么,八处分支全归自述'],
    ['composer/components/DrawerPickList.tsx', '组头 / 一行几格 / 空态六处分支全归自述'],
    ['composer/components/ComposerInput.tsx', 'chip 画成什么、记号怎么算,两样都归自述'],
    ['content/user-message.tsx', '两张 switch 收成一条通路'],
    /* 09-14 所见即所发新进来的三处:这条链从「气泡那一头」长到了「发送那一路」。 */
    ['data/chat-source.ts', '段原样进那格乐观 entry,一个种类名都不看'],
    /* S4-b 笔 1:那格乐观 entry 随机器搬进了旧实现,判据跟着代码走。 */
    ['data/chat-machine-legacy.ts', '段原样进那格乐观 entry,一个种类名都不看'],
    ['data/chat-fold.ts', '`PendingSend.segments` 只是一串段,形归各家自述'],
    ['content/ChatStream.tsx', '在飞与落账同一只 `UserBubble`,画法归 `render(ref)`'],
    /* B2 新进来的五处:这条链从「用户那句话」长到了「助手那句话」。 */
    ['content/markdown/to-inline.ts', 'html 节点只认「这是不是一条 ref 标签」'],
    ['content/markdown/to-blocks.ts', '整段只有标签的 html 块翻成一段话,不问是哪一种'],
    ['content/blocks/inline/InlineRun.tsx', '`ref` 那一支只把标签递给注册表'],
    ['references/segment.ts', '标签扫描者与各家正则平级,谁都不点名'],
    ['references/ReferenceTagChip.tsx', '认得出交给那一种画,认不出画中性 chip'],
    /* 09-20 新进来的一处:一格行内码整格是不是一枚引用,也只问注册表。 */
    ['references/ReferenceCodeChip.tsx', '整格问注册表,认不出原样画成一格码'],
  ])('%s 里没有种类 id 字面量(%s)', (relative) => {
    const hits = codeOf(relative).match(KIND_LITERAL) ?? []
    expect(hits).toEqual([])
  })

  /**
   * **`draft.chip(hit)` 那一格已经退役**(09-14):从前落稿那一头自己说「chip 上
   * 写什么」,于是同一枚引用在草稿里一种写法、在气泡里另一种写法(`render(ref)`)
   * —— 用户按下回车看见的就是 chip 换一次形。今天三个宿主只有一份形,所以这五处
   * 里一句 `.chip(` 都不许再有。
   */
  it.each([
    ['composer/usePickDrawer.ts'],
    ['composer/components/ComposerInput.tsx'],
    ['content/ChatStream.tsx'],
    ['content/user-message.tsx'],
    ['data/chat-source.ts'],
    ['data/chat-machine-legacy.ts'],
  ])('%s 里没有一句 `.chip(` —— 落稿交的是 Ref,不是一枚画好的 chip', (relative) => {
    expect(codeOf(relative)).not.toContain('.chip(')
  })

  it('`parseToken` 里没有 `@` / `/` 的手写正则 —— 触发表由自述并出来', () => {
    const code = codeOf('references/registry.ts')
    // 触发字符只能来自 `kind.source.trigger`,所以这只文件里不许出现它们的字面量。
    expect(code).not.toMatch(/['"`]@['"`]/)
    expect(code).not.toMatch(/['"`]\/['"`]/)
  })
})

describe('② 注册表', () => {
  afterEach(() => {
    // 演练与重复拒那几条动了表,跑完把 barrel 那七种装回来。
    resetReferenceKinds()
    vitestReloadBarrel()
  })

  it('barrel import 就是「这台上认得哪几种引用」', () => {
    expect(referenceKindList().map((k) => k.id)).toEqual([
      'file',
      'dir',
      'tool',
      'command',
      'skill',
      'plugin',
      // A2-c:agent 自报的命令。`/` 下的第四组,落稿归命令那一家。
      'agent-command',
      'prompt',
      'page',
      'attachment',
      // B2:出处。只从助手那边来(`<ref type="reference" href="…"/>`)。
      'reference',
    ])
  })

  it('重复 id **抛**,不静默覆盖', () => {
    const one: ReferenceKind = { id: 'dup' }
    const two: ReferenceKind = { id: 'dup' }
    const off = registerReferenceKind(one)
    // 同一份自述再登记一次是恒等(热更那条路会这样),换一份才是真冲突。
    expect(() => registerReferenceKind(one)).not.toThrow()
    expect(() => registerReferenceKind(two)).toThrow(/重复注册/)
    off()
    expect(referenceKindOf('dup')).toBeUndefined()
  })

  it('认得出却画不出来 = 在登记那一刻抛(不许在屏幕上开天窗)', () => {
    expect(() =>
      registerReferenceKind({
        id: 'blind',
        parse: { part: { type: 'x', toRef: () => ({}) } },
      }),
    ).toThrow(/画不出来/)
  })

  it('reset 之后一个字符都不触发 —— 没登记 = 这台上没有这种能力', () => {
    resetReferenceKinds()
    expect(parseToken('看看 @a', '看看 @a')).toBeNull()
    expect(referencePickKinds()).toHaveLength(0)
  })
})

/**
 * ── ③ 陌生能力演练:「@ 一条会话」(正本 §3)────────────────────────────────
 *
 * 设计这一单的时候**没想过**会话也能被引用。这一段现造一份自述、现登记,
 * 然后逐条问:它进不进抽屉、落不落得了稿、气泡认不认得出、画不画得出、点不点得了。
 * 全程**一个生产文件都不改**(这只测试文件里没有任何 `readFileSync` 之外的
 * 生产路径改动),这就是「加功能不许改骨架」在这条链上的兑现。
 */
describe('③ 陌生能力演练:@ 一条会话', () => {
  const opened: string[] = []

  interface SessionHit {
    id: string
    title: string
  }

  const sessionKind: ReferenceKind<SessionHit, { kind: 'sessionRef'; id: string }> = {
    id: 'session',
    source: {
      trigger: '@',
      where: 'anywhere',
      tokenChars: '.-',
      group: { key: 'composer.headFiles' },
      hint: 'composer.hintFile',
      useQuery: (ctx) => ({
        hits: ctx.active ? [{ id: 's1', title: '上一条会话' }] : [],
        status: 'ready',
      }),
      row: (hit) => ({ primary: hit.title }),
    },
    draft: {
      toRef: (hit) => ({ kind: 'sessionRef' as const, id: hit.id }),
      token: (ref) => `{{session:${ref.id}}}`,
      expand: (token) => `@session:${token.slice('{{session:'.length, -2)}`,
    },
    parse: {
      text: {
        pattern: /(^|\s)@session:([A-Za-z0-9_-]+)/g,
        toRef: (m) => ({
          ref: { kind: 'sessionRef' as const, id: m[2] },
          start: m.index + m[1].length,
          end: m.index + m[0].length,
        }),
      },
    },
    render: (ref) => ({
      className: 'session-chip',
      label: ref.id,
      clickable: true,
      tooltipKey: 'composer.headFiles',
    }),
    open: (ref) => {
      opened.push(ref.id)
      return true
    },
  }

  let off: (() => void) | undefined
  afterEach(() => {
    off?.()
    off = undefined
    opened.length = 0
  })

  it('一行登记之后:抽屉里有它、落得了稿、认得出、画得出、点得了', () => {
    off = registerReferenceKind(sessionKind)

    // ① 拾取:`@` 这个字符下多了一家,抽屉按登记序把它排在文件后面。
    const ids = referencePickKinds()
      .filter((k) => k.source!.trigger === '@')
      .map((k) => k.id)
    expect(ids).toEqual(['file', 'tool', 'session'])

    const view = buildPickView([
      {
        kind: sessionKind,
        result: sessionKind.source!.useQuery({
          trigger: '@',
          query: '',
          cwd: null,
          roots: [],
          sessionId: '',
          active: true,
        }),
      },
    ])
    expect(view.groups[0].entries[0].row.primary).toBe('上一条会话')

    // ② 落稿:选中的候选变成哪一枚引用、它在句子里占哪几个字、出站展成什么。
    const hit = view.groups[0].entries[0].hit as SessionHit
    const picked = sessionKind.draft!.toRef(hit)
    expect(picked).toEqual({ kind: 'sessionRef', id: 's1' })
    const token = sessionKind.draft!.token(picked)
    expect(token).toBe('{{session:s1}}')
    expect(sessionKind.draft!.expand!(token)).toBe('@session:s1')

    // ③ 认出:气泡里那句话被切成 文字 + 一枚会话引用 + 文字。
    const segs = segmentReferenceText('看看 @session:s1 那条')
    expect(segs.map((s) => s.kindId)).toEqual([null, 'session', null])
    expect(segs[1].value).toEqual({ kind: 'sessionRef', id: 's1' })

    // ④ 呈现 + ⑤ 打开。
    const spec = sessionKind.render!(segs[1].value as { kind: 'sessionRef'; id: string })
    expect(spec.clickable).toBe(true)
    expect(spec.label).toBe('s1')
    expect(referenceKindOf('session')!.open!(segs[1].value as never, {})).toBe(true)
    expect(opened).toEqual(['s1'])
  })

  /**
   * ── 演练的第二半:**在飞那一格也得画得出**(09-14,所见即所发;正本 §6.4)──
   *
   * 从前这段演练只问到「气泡认不认得出」—— 而在飞的那一格当时画的是
   * `entry.text` 纯文本,一种新引用在那一段里必然是一串裸记号。今天它画的是
   * **段**,所以演练要问到三个宿主:
   *   ① composer 的草稿读得出这一枚(`segments()` 里它是一段引用,不是几个字);
   *   ② 那串段原样进 `PendingSend.segments`,画出来是**同一枚 chip**;
   *   ③ 落账之后按线上那句话重新切,切出来的还是**同一枚**。
   *
   * 三条全程**一个生产文件都不改** —— 这只文件里除了 `readFileSync` 与上面那份
   * 假自述,没有任何生产路径的改动。
   */
  it('在飞那一格与落账那一格画的是同一枚(段 → 句子 → 段,往返不变)', () => {
    off = registerReferenceKind(sessionKind)

    // ① composer 那一头:草稿里那一枚是**一段引用**(Ref 原样躺着)。
    const hit: SessionHit = { id: 's1', title: '上一条会话' }
    const drafted = [
      { kindId: null, value: { kind: 'text', text: '看看 ' } },
      { kindId: sessionKind.id, value: sessionKind.draft!.toRef(hit) },
      { kindId: null, value: { kind: 'text', text: ' 那条' } },
    ]

    // ② 在飞:`PendingSend.segments` 原样是它,画出来是那一枚 chip。
    const flying = render(createElement(SegmentsView, { segments: drafted }))
    expect(flying.container.textContent).toBe('看看 s1 那条')
    expect(flying.container.querySelector('.session-chip')).toBeTruthy()

    // ③ 落账:线上那句话(段的投影)重新切,切出来的还是同一枚。
    const wire = projectSegmentsToText(drafted)
    expect(wire).toBe('看看 @session:s1 那条')
    const landed = segmentReferenceText(wire)
    expect(landed.map((seg) => seg.kindId)).toEqual([null, 'session', null])
    expect(landed[1].value).toEqual(drafted[1].value)

    // 画出来逐字相同 —— 「一条消息从按下回车到落账一次形都不换」的那句读数。
    const settled = render(createElement(SegmentsView, { segments: landed }))
    expect(settled.container.innerHTML).toBe(flying.container.innerHTML)
  })

  it('反证:把那一行登记去掉,同一句话原样落回文字', () => {
    const segs = segmentReferenceText('看看 @session:s1 那条')
    expect(segs.map((s) => s.kindId)).toEqual([null])
    expect(segs[0].value).toEqual({ kind: 'text', text: '看看 @session:s1 那条' })
  })
})

/**
 * ── ④ 陌生能力演练(线上标签那一半,B2;正本 §3)───────────────────────────
 *
 * 同一条法,换一条链:这一次现造的那一种走的是 `<ref type="drill-session" …/>`,
 * 而它要在**助手那句话**里画得出来(markdown → 行内树 → `InlineRun`)、在
 * **用户那句话**里认得出来(`segmentReferenceText`),点得了它自己的 `open`。
 *
 * 全程一个生产文件都不改 —— 这只文件里除了 `readFileSync` 与下面那份假自述,
 * 没有任何生产路径的改动。答不出这一段 = 骨架没抽到位。
 */
describe('④ 陌生能力演练(线上标签):<ref type="drill-session"/>', () => {
  const opened: string[] = []

  interface DrillRef {
    kind: 'drillRef'
    id: string
  }

  const drillKind: ReferenceKind<never, DrillRef> = {
    id: 'drill-session',
    tag: {
      type: 'drill-session',
      toRef: (tag) => (tag.attrs.id ? { kind: 'drillRef', id: tag.attrs.id } : null),
      toTag: (ref) => ({ type: 'drill-session', attrs: { id: ref.id } }),
    },
    render: (ref) => ({
      className: 'drill-chip',
      dataKind: 'drillRef',
      label: `会话 ${ref.id}`,
      clickable: true,
    }),
    open: (ref) => {
      opened.push(ref.id)
      return true
    },
  }

  let off: (() => void) | undefined
  afterEach(() => {
    off?.()
    off = undefined
    opened.length = 0
  })

  it('①助手那句话里画得出、点得了', () => {
    off = registerReferenceKind(drillKind)

    const blocks = parseMarkdown('看 <ref type="drill-session" id="s9"/> 这条')
    expect(blocks).toHaveLength(1)
    const block = blocks[0].block as { kind: string; inline: InlineNode[] }
    expect(block.kind).toBe('paragraph')
    expect(block.inline.map((n) => n.type)).toEqual(['text', 'ref', 'text'])

    const view = render(createElement(InlineRun, { nodes: block.inline }))
    const chip = view.container.querySelector('.drill-chip') as HTMLElement
    expect(chip).toBeTruthy()
    expect(chip.textContent).toBe('会话 s9')
    fireEvent.click(chip)
    expect(opened).toEqual(['s9'])
  })

  it('②用户那句话里也认得出 —— 标签是与各家正则平级的一名扫描者', () => {
    off = registerReferenceKind(drillKind)

    const segs = segmentReferenceText('先看 <ref type="drill-session" id="s9"/>,再说')
    expect(segs.map((seg) => seg.kindId)).toEqual([null, 'drill-session', null])
    expect(segs[1].value).toEqual({ kind: 'drillRef', id: 's9' })

    // 段 → 句子 → 段:往返逐字不变(「两者互为投影」那条不变量扩到 tag 形)。
    const wire = projectSegmentsToText(segs)
    expect(wire).toBe('先看 <ref type="drill-session" id="s9"/>,再说')
    expect(segmentReferenceText(wire)).toEqual(segs)
  })

  it('③反证:没有那一行登记,同一条标签画成一枚中性不可点 chip,一个字都不吞', () => {
    const blocks = parseMarkdown('看 <ref type="drill-session" id="s9"/> 这条')
    const block = blocks[0].block as { kind: string; inline: InlineNode[] }
    const view = render(createElement(InlineRun, { nodes: block.inline }))
    expect(view.container.querySelector('.drill-chip')).toBeNull()
    // 缺省投影:没有 label 就念最像地址的那一格属性 —— 这里只有 `id`。
    expect(view.container.textContent).toBe('看 s9 这条')
    expect(view.container.querySelector('button')).toBeNull()

    // 用户那句话里更直白:认不出的标签**原样留字**。
    expect(segmentReferenceText('看 <ref type="drill-session" id="s9"/>')).toEqual([
      { kindId: null, value: { kind: 'text', text: '看 <ref type="drill-session" id="s9"/>' } },
    ])
  })
})

/**
 * ── ⑤ 陌生能力演练(行内码那一半,09-20;正本 §3)───────────────────────────
 *
 * 又一条链:这一次现造的那一种认的是**一格行内码的全文**(`#123` 这种 issue 号)
 * —— 设计「行内码整格是一枚引用」那一单时想的只有路径,这一段问的就是「换一种
 * 完全不是路径的东西,骨架接不接得住」。
 *
 * 全程一个生产文件都不改:注册表只管挨家问,`InlineRun` / `ReferenceCodeChip`
 * 里一个种类名都没有,「像不像路径」那句判据住在路径那两家自己的 `toRef` 第一行。
 */
describe('⑤ 陌生能力演练(行内码):`#123` 是一枚 issue 引用', () => {
  const opened: string[] = []

  interface IssueRef {
    kind: 'issueRef'
    id: string
  }

  const issueKind: ReferenceKind<never, IssueRef> = {
    id: 'drill-issue',
    parse: {
      code: {
        toRef: (text) => {
          const m = /^#(\d+)$/.exec(text)
          return m ? { kind: 'issueRef', id: m[1] } : null
        },
      },
    },
    render: (ref) => ({
      className: 'issue-chip',
      dataKind: 'issueRef',
      label: `#${ref.id}`,
      clickable: true,
    }),
    open: (ref) => {
      opened.push(ref.id)
      return true
    },
  }

  let off: (() => void) | undefined
  afterEach(() => {
    off?.()
    off = undefined
    opened.length = 0
  })

  it('一行登记之后:助手那句话里那一格码画成它的 chip,点得了', () => {
    off = registerReferenceKind(issueKind)

    const blocks = parseMarkdown('见 `#123` 那条')
    const block = blocks[0].block as { kind: string; inline: InlineNode[] }
    // 行内树保持**纯 markdown 词汇**:那一格照旧是 `code`,解析发生在画的那一拍。
    expect(block.inline.map((n) => n.type)).toEqual(['text', 'code', 'text'])

    const view = render(createElement(InlineRun, { nodes: block.inline }))
    const chip = view.container.querySelector('.issue-chip') as HTMLElement
    expect(chip).toBeTruthy()
    expect(chip.textContent).toBe('#123')
    fireEvent.click(chip)
    expect(opened).toEqual(['123'])
  })

  it('反证:把那一行登记去掉,同一格码原样是一格 `<code>`', () => {
    const blocks = parseMarkdown('见 `#123` 那条')
    const block = blocks[0].block as { kind: string; inline: InlineNode[] }
    const view = render(createElement(InlineRun, { nodes: block.inline }))
    expect(view.container.querySelector('.issue-chip')).toBeNull()
    expect((view.container.querySelector('code') as HTMLElement).textContent).toBe('#123')
    expect(view.container.querySelector('button')).toBeNull()
  })
})

/**
 * 表被 `resetReferenceKinds()` 清过之后要装回来。
 *
 * 模块只装载一次,所以不能靠再 `import '..'` —— 这里直接把那七份自述重新登记
 * 一遍(它们是模块级常量,身份没变,`registerReferenceKind` 对同一份是恒等)。
 */
function vitestReloadBarrel(): void {
  for (const kind of BARREL) registerReferenceKind(kind)
}

const BARREL: ReferenceKind[] = referenceKindList().slice()
