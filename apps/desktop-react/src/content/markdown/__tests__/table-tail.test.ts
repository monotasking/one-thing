import { describe, expect, it } from 'vitest'
import { commitTable } from '../table-tail'
import { parseMarkdown } from '../parse'


const HEAD = '| 书名 | 作者 | 分类 | 出版社 | 出版年份 | 页数 | 评分 |'

const shapeOf = (text: string) =>
  parseMarkdown(text).map((entry) => entry.block.kind).join(' | ')

const committed = (source: string) => {
  const result = commitTable(source)
  expect(result, `没有承诺:${JSON.stringify(source)}`).toBeDefined()
  return result!
}

const columnsOf = (text: string) => {
  const table = parseMarkdown(text).find((entry) => entry.block.kind === 'table')
  return (table?.block as { head: unknown[] } | undefined)?.head.length
}

describe('承诺:行首第一根竖线就认(R4b)', () => {
  it('表头还在写 —— 竖线到了第二根就承诺,不等分隔行', () => {
    const result = committed('下面是表。\n| 书名 | 作')
    expect(shapeOf(result.text)).toBe('paragraph | table')
    expect(columnsOf(result.text)).toBe(2)
  })

  it('表头刚换行、分隔行一个字都还没来 —— 照样承诺', () => {
    const result = committed(`${HEAD}\n`)
    expect(shapeOf(result.text)).toBe('table')
    expect(columnsOf(result.text)).toBe(7)
  })

  it('分隔行刚开了一根竖线(`|`)—— 补成整行,不许把它当成一行数据', () => {
    const result = committed('| a | b |\n|')
    expect(shapeOf(result.text)).toBe('table')
    expect(columnsOf(result.text)).toBe(2)
    expect(parseMarkdown(result.text).find(e => e.block.kind === 'table')!.block)
      .toMatchObject({ rows: [] })
  })

  it('分隔行只写了个冒号(`| :`)—— 丢掉半格,补满', () => {
    const result = committed('| a | b |\n| :')
    expect(shapeOf(result.text)).toBe('table')
    expect(columnsOf(result.text)).toBe(2)
  })

  it('一根竖线不算表 —— `| 见下文` 是散文的常见起手', () => {
    expect(commitTable('| 见下文')).toBeUndefined()
    expect(commitTable('|---')).toBeUndefined()
  })
})

describe('承诺:表头 + 半截分隔行(R4a 立的那一半,一个字没改)', () => {
  it('一个 `-` 就够 —— 分隔行刚开头就认得出这是一张七列的表', () => {
    const result = committed(`正文。\n${HEAD}\n|-`)
    expect(shapeOf(result.text)).toBe('paragraph | table')
    expect(columnsOf(result.text)).toBe(7)
  })

  it('半截的那一格先收口,再补剩下的(`| :--` → 七格)', () => {
    expect(shapeOf(committed(`正文。\n${HEAD}\n| :---: | :--`).text)).toBe('paragraph | table')
  })

  it('真机录屏里的那一行(六格半,共七列)', () => {
    expect(shapeOf(committed(`${HEAD}\n|------|------|------|--------|----------|-----`).text)).toBe('table')
  })

  it('表前**没有空行**照样认 —— GFM 允许表打断段落(嫌疑 A 已排除)', () => {
    expect(shapeOf(committed(`这是一段正文。\n${HEAD}\n|---`).text)).toBe('paragraph | table')
  })

  it('补的是最保守的 `---`,不猜对齐 —— 真的冒号到了下一帧自然生效', () => {
    expect(committed('| a | b | c |\n| :-').text).toBe('| a | b | c |\n| :- | --- | --- |')
  })

  it('半格只有冒号:丢掉它,别造出一格非法分隔符', () => {
    expect(committed('| a | b | c |\n| :---: | :').text).toBe('| a | b | c |\n| :---: | --- | --- |')
  })

  it('半格里已经有横杠:收口留着它(对齐冒号照收)', () => {
    expect(committed('| a | b | c |\n| --- | :-').text).toBe('| a | b | c |\n| --- | :- | --- |')
  })

  it('格数已经够了就不必补 —— 完整的分隔行不带换行,GFM 本来就认', () => {
    expect(commitTable('| a | b |\n| --- | :-')).toBeUndefined()
    expect(shapeOf('| a | b |\n| --- | :-')).toBe('table')
    expect(commitTable('| a | b |\n| --- | --- |')).toBeUndefined()
    expect(commitTable('| a | b |\n| --- | --- | --- |')).toBeUndefined()
  })
})

describe('承诺:分隔行漏写(用户截图二的前半)', () => {
  it('表头之后直接来数据行 —— 插一整行分隔行,数据照实进表', () => {
    const result = committed('| a | b |\n| 甲 | 一 |')
    expect(shapeOf(result.text)).toBe('table')
    expect(columnsOf(result.text)).toBe(2)
  })

  it('表头之后来的是散文 —— 表照立,那行散文被 GFM 收成一行数据', () => {
    expect(shapeOf(committed('| a | b |\n这不是分隔行').text)).toBe('table')
    expect(shapeOf('| a | b |\n这不是分隔行')).toBe('paragraph')
  })
})

describe('承诺收得回来:分隔行写完了而格数对不上(用户截图二)', () => {
  it('表头三格、分隔行两格:写完那一刻收回承诺', () => {
    expect(commitTable('| a | b | c |\n| --- | --- |\n')).toBeUndefined()
    expect(commitTable('| a | b | c |\n| --- | --- |\n| 甲 | 一 | 二 |\n')).toBeUndefined()
    expect(shapeOf('| a | b | c |\n| --- | --- |\n')).toBe('paragraph')
  })

  it('收回之后**稳定**:再多来几行数据,判据照样成立,不来回翻', () => {
    for (const more of ['', '| 甲 | 一 | 二 |', '| 甲 | 一 | 二 |\n| 乙 | 三 | 四 |']) {
      expect(commitTable(`| a | b | c |\n| --- | --- |\n${more}`)).toBeUndefined()
    }
  })

  it('格数**对得上**的完整分隔行:解析器自己认得,不必补', () => {
    expect(commitTable('| a | b |\n| --- | --- |\n')).toBeUndefined()
    expect(commitTable('| a |\n| --- |\n| 1 |\n')).toBeUndefined()
  })
})

describe('不该碰的:一个字都不动', () => {
  it('空文本', () => {
    expect(commitTable('')).toBeUndefined()
  })

  it('缩进四格的表:判据自己挡住,不进承诺', () => {
    expect(commitTable('    | a | b |\n    |-')).toBeUndefined()
    expect(shapeOf('    | a | b |\n    |-')).toBe('code')
  })

  it('上一行不像表头(没有竖线)', () => {
    expect(commitTable('普通一段话\n| --- ')).toBeUndefined()
  })
})

describe('单调性由构造保证(承诺不可逆)', () => {
  it('逐字符喂一张七列表:承诺做出之后每一帧都还在', () => {
    const source = `${HEAD}\n| --- | --- | --- | --- | --- | --- | --- |\n| a | b | c | d | e | f | g |`
    let promised = false
    for (let i = 1; i <= source.length; i += 1) {
      const upto = source.slice(0, i)
      const result = commitTable(upto)
      const isTable = result
        ? shapeOf(result.text).includes('table')
        : shapeOf(upto).includes('table')
      if (promised) expect(isTable, `第 ${i} 个字符处承诺被收回了:${JSON.stringify(upto)}`).toBe(true)
      if (isTable) promised = true
    }
    expect(promised).toBe(true)
  })
})
