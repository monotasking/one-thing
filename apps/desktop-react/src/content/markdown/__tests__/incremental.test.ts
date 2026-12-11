import { describe, expect, it } from 'vitest'
import { MarkdownStream, parseFrame, PARSE_INTERVAL_MS, STALE_PARSE_MS } from '../incremental'
import { stableCut } from '../stable-cut'
import { blockKey } from '../../assemble/key'


function stream(step = 1000) {
  let now = 0
  const s = new MarkdownStream(() => {
    now += step
    return now
  })
  return s
}

function keys(frame: { blocks: { kind: string }[]; offsets: readonly number[] }) {
  return frame.blocks.map((block, index) =>
    blockKey('seg', index, block as never, frame.offsets[index]),
  )
}

describe('未闭合围栏三态', () => {
  it('没闭合 → code(closed:false),逐行长出来', () => {
    const s = stream()
    const a = s.parse('m', '```ts\nconst a = 1', true)
    expect(a.blocks).toEqual([{ kind: 'code', lang: 'ts', source: 'const a = 1', closed: false }])

    const b = s.parse('m', '```ts\nconst a = 1\nconst b = 2', true)
    expect(b.blocks[0]).toMatchObject({ closed: false, source: 'const a = 1\nconst b = 2' })
  })

  it('闭合那一刻 → closed:true,块的 key 不变(原位换装,不重挂)', () => {
    const s = stream()
    const open = s.parse('m', '```ts\nconst a = 1\n', true)
    const closed = s.parse('m', '```ts\nconst a = 1\n```', true)
    expect(open.blocks[0]).toMatchObject({ closed: false })
    expect(closed.blocks[0]).toMatchObject({ closed: true })
    expect(keys(closed)).toEqual(keys(open))
  })

  it('闭合之后再追加正文,代码块整块不动', () => {
    const s = stream()
    const before = s.parse('m', '```ts\nx\n```', true)
    const after = s.parse('m', '```ts\nx\n```\n\n后面一段话', true)
    expect(after.blocks[0]).toEqual(before.blocks[0])
    expect(keys(after)[0]).toBe(keys(before)[0])
  })
})

describe('frontmatter:收尾之后才成块', () => {
  it('未闭合时不产 properties;闭合后与全量解析同块同偏移', () => {
    const s = stream()
    expect(s.parse('m', '---\ntitle: x', true).blocks.map((block) => block.kind)).not.toContain('properties')

    const doc = '---\ntitle: x\n---\n\n正文'
    const live = s.parse('m', doc, true)
    const cold = parseFrame(doc)
    expect(live.blocks.map((block) => block.kind)).toEqual(['properties', 'paragraph'])
    expect(live.offsets).toEqual(cold.offsets)
  })
})

describe('正在长的表:画表,不画源码', () => {
  it('分隔行一到齐就是表(不再按 code 逐行长)', () => {
    const s = stream()
    const growing = s.parse('m', '| a | b |\n|---|---|\n| 1 | 2', true)
    expect(growing.blocks[0]).toMatchObject({ kind: 'table' })

    const settled = s.parse('m', '| a | b |\n|---|---|\n| 1 | 2 |\n', true)
    expect(settled.blocks[0]).toMatchObject({ kind: 'table' })
    expect(settled.offsets).toEqual(growing.offsets)
  })

  it('图源码走的是另一条:围栏路由判,没闭合按 code,闭合后是 figure', () => {
    const s = stream()
    expect(s.parse('m', '```mermaid\ngraph TD', true).blocks[0]).toMatchObject({ kind: 'code' })
    expect(s.parse('m', '```mermaid\ngraph TD\n```', true).blocks[0]).toMatchObject({
      kind: 'figure',
      figKind: 'mermaid',
    })
  })

  it('整条流里一帧都没有把表画成源码', () => {
    const source = '| 项 | 状态 |\n|---|---|\n| 甲 | 真 |\n| 乙 | 假 |\n| 丙 | 真 |\n'
    const s = stream()
    const kinds: string[] = []
    for (let i = 3; i <= source.length; i += 3) {
      const block = s.parse('m', source.slice(0, i), true).blocks.at(-1)
      if (block) kinds.push(block.kind)
    }
    expect(kinds).not.toContain('code')
    expect(kinds.at(-1)).toBe('table')
  })

  it('表头 + 半截分隔行:补齐分隔行,提前认出这张表(列数按表头)', () => {
    const s = stream()
    const frame = s.parse('m', '| 书名 | 作者 | 分类 | 出版社 |\n|---', true)
    const block = frame.blocks.at(-1)
    expect(block).toMatchObject({ kind: 'table' })
    expect((block as { head: unknown[] }).head).toHaveLength(4)
  })

  it('补出来的字一个都不上屏:块的起点仍是表头那一行', () => {
    const s = stream()
    const frame = s.parse('m', '正文一段。\n\n| a | b |\n|-', true)
    expect(frame.blocks.map((b) => b.kind)).toEqual(['paragraph', 'table'])
    expect(frame.offsets[1]).toBe('正文一段。\n\n'.length)
  })

  it('不流了就不补 —— 落定的文本是什么就是什么(流式与冷加载同一条路)', () => {
    const s = stream()
    expect(s.parse('m', '| a | b |\n|-', false).blocks.at(-1)).toMatchObject({ kind: 'paragraph' })
  })
})

describe('key 稳定性:同源重解析逐字相等', () => {
  it('一段正文按帧长出来,前缀的 key 每一帧都不变', () => {
    const full = '开头一段\n\n```ts\nconst a = 1\n```\n\n结尾一段'
    const s = stream()
    let prev: string[] = []
    for (let i = 1; i <= full.length; i += 1) {
      const frame = s.parse('m', full.slice(0, i), true)
      const now = keys(frame)
      const shared = Math.min(prev.length, now.length)
      for (let k = 0; k < shared; k += 1) {
        if (prev[k] !== now[k]) {
          expect(prev[k].split(':')[0]).toBe(now[k].split(':')[0])
        }
      }
      prev = now
    }
  })

  it('key 只认源偏移,不认下标 —— 下标平移一格不会换 key', () => {
    const block = { kind: 'paragraph', inline: [] } as never
    expect(blockKey('seg', 5, block, 42)).toBe(blockKey('seg', 9, block, 42))
    expect(blockKey('seg', 0, block, 42)).not.toBe(blockKey('seg', 0, block, 7))
  })

  it('流式期间前面的块 key 一帧都没换过(尾巴一直在长)', () => {
    const s = stream()
    const head = keys(s.parse('m', '开头\n\n第二段', true))[0]
    for (const text of ['开头\n\n第二段落', '开头\n\n第二段落。\n\n第三段', '开头\n\n第二段落。\n\n第三段完']) {
      expect(keys(s.parse('m', text, true))[0]).toBe(head)
    }
  })
})

describe('增量 = 全量:切点错一次,屏幕就会说谎', () => {
  const SAMPLES = [
    '一段话\n\n第二段\n\n# 标题\n\n正文',
    '- a\n\n- b\n\n收尾',
    '> 引用\n\n> 还是引用\n\n正文',
    '| a | b |\n|---|---|\n| 1 | 2 |\n\n后面',
    '```ts\nconst a = 1\n```\n\n后面\n\n```py\nx = 1\n```',
    '正文\n\n    缩进代码\n\n正文二',
    '<div>\n\n</div>\n\n正文',
    '[^1]: 脚注\n\n    还是脚注\n\n正文',
    '1. a\n\n2. b\n\n正文',
    '一段话\n\n---\n\n## 标题\n\n1. 第一步',
  ]

  it.each(SAMPLES)('按帧喂完整段,每一帧都与全量解析同结果:%j', (sample) => {
    const s = stream()
    for (let i = 1; i <= sample.length; i += 1) {
      const text = sample.slice(0, i)
      expect(s.parse('m', text, false)).toEqual(parseFrame(text))
    }
  })

  it.each(SAMPLES)('多字符一帧(2..8 字/帧)同样与全量解析同结果:%j', (sample) => {
    for (let chunk = 2; chunk <= 8; chunk += 1) {
      const s = stream()
      for (let i = chunk; i < sample.length + chunk; i += chunk) {
        const text = sample.slice(0, Math.min(i, sample.length))
        expect(s.parse('m', text, false)).toEqual(parseFrame(text))
      }
    }
  })

  it('帧边界劈开 `---` 时,分隔线仍然是分隔线(不是空列表 + 一段 `--`)', () => {
    const md = '一段话\n\n---\n\n## 标题'
    const s = stream()
    s.parse('m', '一段话\n\n-', true)
    expect(s.parse('m', md, true).blocks.map((block) => block.kind)).toEqual([
      'paragraph',
      'divider',
      'heading',
    ])
  })

  it('切点只落在「空行 + 顶格 + 开的是不可续的新块」上', () => {
    expect(stableCut('- a\n\n正文')).toBe(0)
    expect(stableCut('> q\n\n正文')).toBe(0)
    expect(stableCut('一段\n\n二段')).toBe(4)
    expect(stableCut('```\n\n还在围栏里')).toBe(0)
  })
})

describe('解析节流:每帧至多一次', () => {
  it('节流窗里不重解析,把追加的字符贴到未闭合围栏的尾巴上', () => {
    let now = 0
    let parses = 0
    const s = new MarkdownStream(() => now)
    const parse = (text: string) => {
      parses += 1
      return s.parse('m', text, true)
    }

    parse('```ts\nconst a')
    now += 1
    const spliced = parse('```ts\nconst a = 1')
    expect(spliced.blocks[0]).toMatchObject({ kind: 'code', source: 'const a = 1', closed: false })

    now += PARSE_INTERVAL_MS
    expect(parse('```ts\nconst a = 1\n```').blocks[0]).toMatchObject({ closed: true })
    expect(parses).toBe(3)
  })

  it('追加里含空行 / 围栏起手式时不贴,当场退回真解析', () => {
    let now = 0
    const s = new MarkdownStream(() => now)
    s.parse('m', '一段', true)
    now += 1
    expect(s.parse('m', '一段\n\n二段', true).blocks).toHaveLength(2)
  })

  it('不流了就把帧缓存丢掉 —— 历史消息由装配管线按引用 memo,不留第二份', () => {
    const s = stream()
    s.parse('m', '一段', true)
    s.forget('m')
    expect(s.parse('m', '一段', false)).toEqual(parseFrame('一段'))
  })
})

describe('表的一路:裸段落 → 表,一次,不回头', () => {
  const HEAD = '| 项目 | 负责人 | 阶段 | 开始 | 结束 | 工时 | 进度 | 风险 | 优先级 | 依赖 | 状态 | 备注 | 验收 |'
  const SEP = '| :---: | :---: | :---: | :---: | :---: | :---: | ---: | :--- | :---: | :---: | :---: | :--- | :---: |'
  const ROW = '| 排期一 | 甲乙 | 设计 | 09-01 | 09-11 | 10 | 10% | 低 | P1 | 无 | 进行中 | 说明 | 待验 |'
  const SOURCE = `下面是排期表。\n${HEAD}\n${SEP}\n${ROW}\n${ROW}\n`

  function trail(step: number): string[] {
    const s = stream()
    const out: string[] = []
    for (let i = step; i <= SOURCE.length; i += step) {
      const kind = s.parse('m', SOURCE.slice(0, i), true).blocks.at(-1)?.kind
      if (kind && kind !== out.at(-1)) out.push(kind)
    }
    return out
  }

  it('2 字/帧:paragraph → table,就这两段', () => {
    expect(trail(2)).toEqual(['paragraph', 'table'])
  })

  it('6 字/帧同一条轨迹(粒度不改变形)', () => {
    expect(trail(6)).toEqual(['paragraph', 'table'])
  })

  it('一帧都没有 code —— 表不许以源码示人', () => {
    expect(trail(2)).not.toContain('code')
    expect(trail(6)).not.toContain('code')
  })
})

describe('停摆太久:不追帧,直接全量', () => {
  const SOURCE = '第一段。\n\n```ts\nconst a = 1\n```\n\n| a | b |\n| --- | --- |\n| 1 | 2 |\n\n收尾一段。'

  it('隔了 2 秒以上再来,结果与全量解析逐格相同', () => {
    let now = 0
    const s = new MarkdownStream(() => now)
    now = 1000
    s.parse('m', SOURCE.slice(0, 20), true)
    now = 1000 + STALE_PARSE_MS + 1
    const after = s.parse('m', SOURCE, true)
    const full = parseFrame(SOURCE)
    expect(after.blocks.map((b) => b.kind)).toEqual(full.blocks.map((b) => b.kind))
    expect(after.offsets).toEqual(full.offsets)
  })

  it('正常节拍(16ms 量级)照旧走增量,一个字没变', () => {
    let now = 0
    const s = new MarkdownStream(() => (now += 20))
    s.parse('m', SOURCE.slice(0, 20), true)
    const after = s.parse('m', SOURCE, true)
    expect(after.blocks.map((b) => b.kind)).toEqual(parseFrame(SOURCE).blocks.map((b) => b.kind))
  })
})
