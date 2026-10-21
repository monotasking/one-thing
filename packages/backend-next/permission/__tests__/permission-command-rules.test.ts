import { promises as fs } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { CommandRuleBook } from '../permission-command-rules.js'
import { PERMISSION_SETTINGS, type PermissionSettings, type PermissionSettingsAccess } from '../permission-settings.js'

const slowSettings = (initial: PermissionSettings['commandRules'] = {}): PermissionSettingsAccess & { readonly patches: number[] } => {
  const current = { value: { defaultYolo: false, commandRules: initial } as PermissionSettings }
  const patches: number[] = []
  return {
    patches,
    get: () => current.value,
    patch: async (patch) => {
      await new Promise((resolve) => setTimeout(resolve, 5))
      current.value = { ...current.value, ...patch }
      patches.push(Object.keys(patch).length)
    },
  }
}

let root: string
beforeEach(async () => { root = await fs.mkdtemp(path.join(os.tmpdir(), 'command-rules-')) })
afterEach(async () => { await fs.rm(root, { recursive: true, force: true }) })

describe('命令规则(设置 permissions.commandRules,按工作目录真实路径)', () => {
  it('老设置文件只有 defaultYolo:照读,commandRules 缺省 {}', () => {
    expect(PERMISSION_SETTINGS.schema.parse({ defaultYolo: true })).toEqual({ defaultYolo: true, commandRules: {} })
    expect(PERMISSION_SETTINGS.schema.parse({})).toEqual({ defaultYolo: false, commandRules: {} })
  })

  it('按真实路径记:经符号链接写的工作目录与原目录是同一份规则;别的工作目录读不到', async () => {
    const workdir = path.join(root, 'work')
    const alias = path.join(root, 'alias')
    const other = path.join(root, 'other')
    await fs.mkdir(workdir)
    await fs.mkdir(other)
    await fs.symlink(workdir, alias)
    const settings = slowSettings()
    const book = new CommandRuleBook(settings)
    await (await book.of(alias)).remember(['git push'])
    expect(settings.get().commandRules).toEqual({ [await fs.realpath(workdir)]: ['git push'] })
    expect((await book.of(workdir)).allowed).toEqual(['git push'])
    expect((await book.of(other)).allowed).toEqual([])
  })

  it('追加不重复、保留原有顺序;已经都在就不写设置', async () => {
    const workdir = path.join(root, 'work')
    await fs.mkdir(workdir)
    const real = await fs.realpath(workdir)
    const settings = slowSettings({ [real]: ['ls'] })
    const book = new CommandRuleBook(settings)
    await (await book.of(workdir)).remember(['git add', 'ls', 'git add'])
    expect(settings.get().commandRules[real]).toEqual(['ls', 'git add'])
    await (await book.of(workdir)).remember(['ls'])
    expect(settings.patches).toHaveLength(1)
  })

  it('同时答的几个 always(同一个工作目录、不同工作目录)都留下,不互相覆盖', async () => {
    const [a, b] = ['a', 'b'].map((name) => path.join(root, name))
    await fs.mkdir(a)
    await fs.mkdir(b)
    const settings = slowSettings()
    const book = new CommandRuleBook(settings)
    const [rulesA, rulesA2, rulesB] = await Promise.all([book.of(a), book.of(a), book.of(b)])
    await Promise.all([rulesA.remember(['git push']), rulesA2.remember(['npm test']), rulesB.remember(['ls'])])
    expect(settings.get().commandRules).toEqual({ [await fs.realpath(a)]: ['git push', 'npm test'], [await fs.realpath(b)]: ['ls'] })
  })

  it('没有工作目录:没有放过的类,记不住(拒)', async () => {
    const book = new CommandRuleBook(slowSettings())
    const rules = await book.of(null)
    expect(rules.allowed).toEqual([])
    await expect(rules.remember(['ls'])).rejects.toThrow('没有工作目录')
  })
})
