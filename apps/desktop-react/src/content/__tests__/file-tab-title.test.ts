import { describe, expect, it } from 'vitest'
import { fileTabNoteOf } from '../file-tab-title'
import { terminalTabName } from '../terminal/tab-name'
import { contentKindOf } from '../../workbench/kinds'
import '../kinds/index'

describe('同名文件后面补所在目录', () => {
  it('没有同名文件:什么都不补', () => {
    expect(fileTabNoteOf('/repo/src/a.ts', ['/repo/src/b.ts'])).toBeUndefined()
  })

  it('同名:从公共目录往下补目录', () => {
    const open = ['/repo/src/a.ts', '/repo/test/unit/a.ts']
    expect(fileTabNoteOf(open[0], open)).toBe('src')
    expect(fileTabNoteOf(open[1], open)).toBe('test/unit')
  })

  it('其中一个就在公共目录里:补公共目录自己的名字', () => {
    const open = ['/repo/a.ts', '/repo/src/a.ts']
    expect(fileTabNoteOf(open[0], open)).toBe('repo')
    expect(fileTabNoteOf(open[1], open)).toBe('src')
  })

  it('公共目录是根', () => {
    const open = ['/a/x/a.ts', '/b/x/a.ts']
    expect(fileTabNoteOf(open[0], open)).toBe('a/x')
    expect(fileTabNoteOf(open[1], open)).toBe('b/x')
  })

  it('同一个路径开了两格:不是同名', () => {
    expect(fileTabNoteOf('/repo/src/a.ts', ['/repo/src/a.ts', '/repo/src/a.ts'])).toBeUndefined()
  })

  it('`file` 自述:名字完整、不截断,目录是附注', () => {
    const kind = contentKindOf('file')!
    const a = { kind: 'file', key: '/repo/src/a.ts' }
    const b = { kind: 'file', key: '/repo/test/a.ts' }
    expect(kind.title(a).text).toBe('a.ts')
    expect(kind.tabNote?.(a, [a, b])).toBe('src')
    expect(kind.tabFull).toBe(true)
  })
})

describe('终端标签的名字', () => {
  it.each([
    ['zsh', '/w/app', { text: 'app' }],
    ['', '/w/app', { text: 'app' }],
    ['app', '/w/app', { text: 'app' }],
    ['npm run dev', '/w/app', { text: 'app', note: 'npm run dev' }],
    ['me@mac:~/code/start-electron', '/w/app', { text: 'start-electron' }],
    ['~', '/w/app', { text: '~' }],
    ['npm run dev', undefined, { text: 'npm run dev' }],
  ])('%s @ %s', (title, cwd, want) => {
    expect(terminalTabName(title, cwd)).toEqual(want)
  })
})
