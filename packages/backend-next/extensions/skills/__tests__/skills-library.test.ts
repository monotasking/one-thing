import path from 'node:path'
import { describe, expect, it } from 'vitest'
import type { DirEntry, FileAccess, FileStat } from '@onething/backend-next/extension'
import { SkillLibrary } from '../skills-library.js'

interface Armed {
  readonly target: string
  readonly kind: 'file' | 'directory'
  stopped: boolean
  readonly fire: () => void
}

function memoryFiles() {
  const contents = new Map<string, string>()
  const armed: Armed[] = []
  const holds = new Map<string, Promise<void>>()
  const under = (dir: string): string[] => [...contents.keys()].filter((file) => file.startsWith(`${dir}/`))
  const arm = (target: string, kind: Armed['kind'], onChange: () => void): (() => void) => {
    const watch: Armed = { target, kind, stopped: false, fire: () => { if (!watch.stopped) onChange() } }
    armed.push(watch)
    return () => { watch.stopped = true }
  }
  const files: FileAccess = {
    async stat(target): Promise<FileStat | null> {
      if (contents.has(target)) return { kind: 'file', bytes: contents.get(target)!.length, modifiedMs: 0 }
      return under(target).length > 0 ? { kind: 'directory', bytes: 0, modifiedMs: 0 } : null
    },
    async list(dir): Promise<DirEntry[] | null> {
      const names = [...new Set(under(dir).map((file) => path.relative(dir, file).split('/')))].map((parts) => ({ name: parts[0], kind: parts.length > 1 ? 'directory' as const : 'file' as const }))
      return names.length === 0 ? null : [...new Map(names.map((entry) => [entry.name, entry])).values()]
    },
    async readBytes(target) {
      await holds.get(target)
      const text = contents.get(target)
      return text === undefined ? null : Buffer.from(text)
    },
    async realpath(target) { return target },
    watch: (target, onChange) => arm(target, 'file', onChange),
    watchDir: (target, onChange) => arm(target, 'directory', onChange),
    readText: () => { throw new Error('不该读') },
    snapshotDir: () => { throw new Error('用不到') }, makeFreshDir: () => { throw new Error('不该建') },
    readHead: () => { throw new Error('不该读') },
    rename: () => { throw new Error('不该改名') },
  }
  return { files, contents, armed, holds, live: (target: string) => armed.filter((watch) => watch.target === target && !watch.stopped) }
}

const silent = { debug() {}, info() {}, warn() {}, error() {}, child() { return silent } }
const skill = (name: string): string => `---\nname: ${name}\ndescription: ${name}.\n---\n`

describe('技能库的监听', () => {
  it('两个范围同时在扫时,先扫完的一方只清自己的监听,另一方扫描途中挂上的照旧活着', async () => {
    const memory = memoryFiles()
    const home = '/home'
    const workdir = '/work'
    const userSkill = `${home}/.agents/skills/edit/SKILL.md`
    memory.contents.set(userSkill, skill('edit'))
    memory.contents.set(`${workdir}/.agents/skills/gone/SKILL.md`, skill('gone'))
    const library = new SkillLibrary({ files: memory.files, ownDirs: ['/store/skills'], builtinDir: '/builtin', home, log: silent, onChange: () => {} })
    const release: { resolve: () => void } = { resolve: () => {} }
    memory.holds.set(userSkill, new Promise<void>((resolve) => { release.resolve = resolve }))
    const userScan = library.start()
    library.track(workdir)
    for (let turn = 0; turn < 50 && library.catalog(workdir).project.length === 0; turn++) await new Promise((resolve) => setImmediate(resolve))
    expect(library.catalog(workdir).project.map((entry) => entry.name)).toEqual(['gone'])
    expect(memory.live(userSkill)).toHaveLength(1)
    release.resolve()
    await userScan
    expect(library.catalog(workdir).user.map((entry) => entry.name)).toEqual(['edit'])
    expect(memory.live(userSkill)).toHaveLength(1)
    library.close()
  })

  it('每只路径在一个范围里只挂一次;一只 skill 没了它的 SKILL.md 监听停掉,根目录的照旧;close 全停', async () => {
    const memory = memoryFiles()
    const home = '/home'
    const root = `${home}/.agents/skills`
    const fresh = `${root}/fresh/SKILL.md`
    memory.contents.set(fresh, skill('fresh'))
    memory.contents.set(`${root}/keep/SKILL.md`, skill('keep'))
    const library = new SkillLibrary({ files: memory.files, ownDirs: ['/store/skills'], builtinDir: '/builtin', home, log: silent, onChange: () => {} })
    await library.start()
    await library.refresh(null)
    expect(memory.armed.map((watch) => [watch.kind, watch.target]).filter(([, target]) => target !== '/store/skills')).toEqual([
      ['directory', root],
      ['directory', '/builtin'],
      ['file', fresh],
      ['file', `${root}/keep/SKILL.md`],
      ['directory', `${home}/.claude/skills`],
    ])
    memory.contents.delete(fresh)
    memory.live(root)[0].fire()
    await library.ready(null)
    expect(memory.live(fresh)).toEqual([])
    expect(memory.live(root)).toHaveLength(1)
    expect(library.catalog(null).user.map((entry) => entry.name)).toEqual(['keep'])
    library.close()
    expect(memory.armed.filter((watch) => !watch.stopped)).toEqual([])
  })
})
