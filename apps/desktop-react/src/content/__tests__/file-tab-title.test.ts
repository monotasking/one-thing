import { describe, expect, it } from 'vitest'
import { fileTabLabelOf } from '../file-tab-title'
import { contentKindOf } from '../../workbench/kinds'
import '../kinds/index'

describe('文件标签上的名字', () => {
  it('没有同名文件:完整文件名', () => {
    expect(fileTabLabelOf('/repo/src/a.ts', ['/repo/src/b.ts'])).toBe('a.ts')
  })

  it('同名:从公共目录往下画相对路径', () => {
    const open = ['/repo/src/a.ts', '/repo/test/a.ts']
    expect(fileTabLabelOf(open[0], open)).toBe('src/a.ts')
    expect(fileTabLabelOf(open[1], open)).toBe('test/a.ts')
  })

  it('公共目录是根时,相对路径仍不是整条绝对路径', () => {
    const open = ['/a/x/a.ts', '/b/x/a.ts']
    expect(fileTabLabelOf(open[0], open)).toBe('a/x/a.ts')
    expect(fileTabLabelOf(open[1], open)).toBe('b/x/a.ts')
  })

  it('同一个路径开了两格:不是同名,仍是文件名', () => {
    expect(fileTabLabelOf('/repo/src/a.ts', ['/repo/src/a.ts', '/repo/src/a.ts'])).toBe('a.ts')
  })

  it('扩展名与文件名都完整', () => {
    expect(fileTabLabelOf('/repo/src/engine.ts', ['/repo/src/engine.ts', '/repo/test/engine.ts'])).toBe('src/engine.ts')
  })
})

describe('`file` 那一种的自述', () => {
  it('标签名字走同名判据,并且标签不许截断', () => {
    const kind = contentKindOf('file')!
    const a = { kind: 'file', key: '/repo/src/a.ts' }
    const b = { kind: 'file', key: '/repo/test/a.ts' }
    expect(kind.tabTitle?.(a, [a, b])).toBe('src/a.ts')
    expect(kind.tabFull).toBe(true)
  })
})
