import { describe, expect, it } from 'vitest'
import '..'
import {
  looksLikeDirPath,
  looksLikeFilePath,
  parseCodePathRef,
  parseRelativeCodePathRef,
} from '../kinds/path-ref'
import { resolveReferenceCode } from '../registry'

/**
 * **一格行内码整格是一枚引用吗**(09-20,判词整段在 `kinds/path-ref.ts` 的
 * 「行内码整格是一条路径」一节)。
 *
 * 这只文件量的是那两句纯判据本身,以及注册表把它们接起来之后的答案。渲染那一半
 * (画成 chip / 画成 `<code>`、点了去哪)在 `ref-tag-kinds.test.tsx`。
 */

/** 命中就交出那一枚 `FileRef`,不中答 undefined —— 写成一句,下面逐条读起来是表。 */
function fileOf(text: string, baseDir?: string): Record<string, unknown> | undefined {
  const hit = resolveReferenceCode(text, baseDir ? { baseDir } : {})
  return hit?.kindId === 'file' ? (hit.value as Record<string, unknown>) : undefined
}

function dirOf(text: string, baseDir?: string): Record<string, unknown> | undefined {
  const hit = resolveReferenceCode(text, baseDir ? { baseDir } : {})
  return hit?.kindId === 'dir' ? (hit.value as Record<string, unknown>) : undefined
}

describe('① 文件:命中', () => {
  it('中文文件名整条留着', () => {
    expect(fileOf('/Users/me/course/J12-回溯.md')).toEqual({
      kind: 'fileRef',
      path: '/Users/me/course/J12-回溯.md',
    })
  })

  it('`~/` 起笔照认,而且一个字不展(渲染层没有 homedir 这个事实)', () => {
    expect(fileOf('~/proj/a.ts')).toEqual({ kind: 'fileRef', path: '~/proj/a.ts' })
  })

  it.each([
    ['/Users/me/a.ts:12', { line: 12 }],
    ['/Users/me/a.ts:12-30', { line: 12, endLine: 30 }],
    ['/Users/me/a.ts:12:5', { line: 12, col: 5 }],
    ['/Users/me/a.ts#L12', { line: 12 }],
    ['/Users/me/a.ts#L12-L30', { line: 12, endLine: 30 }],
  ])('位置后缀 %s 解成那几格', (text, loc) => {
    expect(fileOf(text)).toEqual({ kind: 'fileRef', path: '/Users/me/a.ts', ...loc })
  })

  it('带了位置就不必有扩展名 —— `/etc/hosts:3` 指的是第 3 行,不可能是目录', () => {
    expect(fileOf('/etc/hosts:3')).toEqual({ kind: 'fileRef', path: '/etc/hosts', line: 3 })
  })

  it('一段也算文件:扩展名够了就不另要段数', () => {
    expect(fileOf('/a.ts')).toEqual({ kind: 'fileRef', path: '/a.ts' })
  })
})

describe('② 文件:不命中(每条挡的是一类假引用)', () => {
  it.each([
    ['/api/files/read', '没有扩展名的路由形 —— 08-19 那条既有裁定'],
    ['/usr/bin', '目录,没有扩展名'],
    ['/v1.0', '`.0` 不含字母,那是版本号不是扩展名'],
    ['/etc/hosts', '无扩展名又没给位置,判不出它是一份文件'],
    ['a/b.ts', '相对路径:首字符就出局'],
    ['/a b.ts', '含空白 —— 认空格就得猜哪个空格是路径的一部分'],
    ['npm run dev', '一句命令,首字符出局'],
    ['/Users/me/x.ts 和别的', '整格不是一条路径,而且不许在码里挖字'],
    ['', '空串'],
    [' /a/b.ts ', '首尾空白是排版,不是路径'],
    ['/Users/me/proj/', '尾斜杠一票否决 —— 那是目录自己说的话'],
    ['~/.onething/project-dirs/{index,data/*}.json', '通配与花括号 = 一段代码,不是一条路(11-27 真文档报的那一格)'],
    ['/Users/me/x*.ts', '通配符同上'],
    ['/Users/me/a,b.ts', '逗号同上(与相对路径那条闸同一份)'],
  ])('%s 不是文件(%s)', (text) => {
    expect(fileOf(text)).toBeUndefined()
  })
})

describe('③ 目录', () => {
  it.each([
    ['/Users/me/proj/src/'],
    ['~/notes/'],
    ['/tmp/build-out/'],
  ])('%s 是目录', (text) => {
    expect(dirOf(text)).toEqual({ kind: 'dirRef', path: text })
  })

  it.each([
    ['/api/users/', '不从任何一个本机根起笔 —— 那是一条 REST 路由'],
    ['/Users/', '只有根,一段太短'],
    ['/', '连根都算不上'],
    ['/Users/me/proj/src', '没有尾斜杠 = 不是目录(壳没有 stat)'],
  ])('%s 不是目录(%s)', (text) => {
    expect(dirOf(text)).toBeUndefined()
  })
})

describe('④ 两句纯判据本身', () => {
  it('`parseCodePathRef` 只拆形状,不判文件还是目录', () => {
    const hit = parseCodePathRef('/Users/me/proj/')
    expect(hit).toEqual({ path: '/Users/me/proj/' })
    expect(looksLikeFilePath(hit!)).toBe(false)
    expect(looksLikeDirPath(hit!)).toBe(true)
  })

  it('行号写成 0:后缀照剥、行号当没给 —— 它指的还是那份文件', () => {
    expect(parseCodePathRef('/a/b.ts:0')).toEqual({ path: '/a/b.ts' })
    expect(fileOf('/a/b.ts:0')).toEqual({ kind: 'fileRef', path: '/a/b.ts' })
  })

  it('区间反着写当只给了起点 —— 落行只认 `line`', () => {
    expect(parseCodePathRef('/a/b.ts:30-12')).toEqual({ path: '/a/b.ts', line: 30 })
  })

  it('整格就是一个位置(前面没有路径)不成立', () => {
    expect(parseCodePathRef(':12')).toBeNull()
  })
})


/**
 * ⑤ 相对路径(11-25):用户拿真回复报到的那一格 —— 行内码里写的是
 * `scratchpad/a.html`,而绝对路径那一句开头就把它挡掉了。现在宿主递下来会话
 * 工作目录,相对路径就有了基准;没有基准时一个字都不变。
 */
describe('⑤ 相对路径:只在宿主说得出基准时才认', () => {
  it('行内码里的相对文件拼成绝对路径,位置后缀照旧剥', () => {
    expect(fileOf('scratchpad/table-code-sample.html', '/Users/me/proj')).toEqual({
      kind: 'fileRef',
      path: '/Users/me/proj/scratchpad/table-code-sample.html',
    })
    expect(fileOf('src/main.ts:12', '/Users/me/proj')).toEqual({
      kind: 'fileRef',
      path: '/Users/me/proj/src/main.ts',
      line: 12,
    })
    expect(fileOf('./a/b.ts', '/Users/me/proj')).toEqual({
      kind: 'fileRef',
      path: '/Users/me/proj/a/b.ts',
    })
    expect(fileOf('../other/b.ts', '/Users/me/proj/src')).toEqual({
      kind: 'fileRef',
      path: '/Users/me/proj/other/b.ts',
    })
  })

  it('相对目录:尾斜杠是判据,拼完补回尾巴', () => {
    expect(dirOf('src/content/', '/Users/me/proj')).toEqual({
      kind: 'dirRef',
      path: '/Users/me/proj/src/content/',
    })
    expect(dirOf('../notes/', '/Users/me/proj/src')).toEqual({
      kind: 'dirRef',
      path: '/Users/me/proj/notes/',
    })
  })

  it('没有基准 = 原样(相对路径仍是一条码,不猜工作目录)', () => {
    expect(fileOf('scratchpad/a.html')).toBeUndefined()
    expect(dirOf('src/content/')).toBeUndefined()
  })

  it.each([
    ['console.log', '裸文件名(带点)是代码,不是一次文件提及'],
    ['npm run dev', '一句命令:含空白'],
    ['src/*.ts', '通配符:那是代码'],
    ['https://e.com/a/b.ts', '有 scheme'],
  ])('%s 不认(%s)', (text) => {
    expect(parseRelativeCodePathRef(text)).toBeNull()
  })

  it('`#L12` 是位置后缀那一形,照剥 —— 与绝对路径同一条', () => {
    expect(parseRelativeCodePathRef('a/b.ts#L12')).toEqual({ path: 'a/b.ts', line: 12 })
    expect(fileOf('a/b.ts#L12', '/Users/me/proj')).toEqual({
      kind: 'fileRef',
      path: '/Users/me/proj/a/b.ts',
      line: 12,
    })
  })

  it('带目录段但没有扩展名、也不是目录 = 两家都不认(形状拆得出,判不出是哪种)', () => {
    expect(parseRelativeCodePathRef('a/b')).toEqual({ path: 'a/b' })
    expect(fileOf('a/b', '/Users/me/proj')).toBeUndefined()
    expect(dirOf('a/b', '/Users/me/proj')).toBeUndefined()
  })
})
