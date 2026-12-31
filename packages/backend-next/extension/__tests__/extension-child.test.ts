import { promises as fs } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { noopLogger } from '@onething/backend-next/logging'
import { systemClock } from '@onething/backend-next/clock'
import { buildWorld } from '../../session/__tests__/session-world.js'
import { defineExtension as defineBuiltin, type ExtensionApi } from '../extension.js'
import { ExtensionChild } from '../extension-child.js'

const place: { dir: string; children: ExtensionChild[] } = { dir: '', children: [] }
beforeEach(async () => { place.dir = await fs.mkdtemp(path.join(os.tmpdir(), 'extension-child-')) })
afterEach(async () => {
  await Promise.all(place.children.splice(0).map((child) => child.close()))
  await fs.rm(place.dir, { recursive: true, force: true })
})

async function child(text: string): Promise<ExtensionChild> {
  const file = path.join(place.dir, 'extension.ts')
  await fs.writeFile(file, text)
  const started = new ExtensionChild({ id: 'probe', file, manifestInFull: false, clock: systemClock, log: noopLogger, trackGroup: () => () => undefined })
  place.children.push(started)
  return started
}

const definition = (fields = ''): string => `export default { manifest: { id: 'probe', name: 'probe', version: '1', description: 'p'${fields} }, activate() {} }`

describe('扩展的进程', () => {
  it('没加载起来说得清为什么:语法错带文件和行、引不到的文件、没交出定义、id 不对、清单里有还不能用的格、自己退出', async () => {
    const cases: [string, RegExp][] = [
      ['const a = 1\nconst b: = 2\n', /extension\.ts:2[\s\S]*const b: = 2/],
      ["import './nowhere.js'\n", /nowhere/],
      ['export const a = 1\n', /export default/],
      [definition().replace("id: 'probe'", "id: 'other'"), /应该是 probe/],
      [definition(', memory: {}'), /memory 还不能用/],
      [definition(', settings: { version: 1 }'), /settings 要写成/],
      ['process.exit(3)\n', /退出码 3/],
      ["throw new Error('一上来就错')\n", /一上来就错/],
    ]
    for (const [text, why] of cases) await expect((await child(text)).manifest(), text).rejects.toThrow(why)
  }, 20_000)

  it('扩展往标准输出乱写不影响说话,写的东西留着能看', async () => {
    const started = await child(`import { execFileSync } from 'node:child_process'\nconsole.log('Content-Length: 5')\nexecFileSync('echo', ['孙进程'], { stdio: 'inherit' })\n${definition()}`)
    expect((await started.manifest()).id).toBe('probe')
    expect(started.output()).toContain('Content-Length: 5')
    expect(started.output()).toContain('孙进程')
  })

  it('同一只扩展登记的时机、命令、会话读取都从另一个进程来;启动失败时登记过的全撤掉', async () => {
    const seen: { api: ExtensionApi | null } = { api: null }
    const world = await buildWorld({ clock: systemClock as never, extensions: [defineBuiltin({ manifest: { id: 'launcher', name: 'l', version: '1', description: 'l' }, activate(api) { seen.api = api } })] })
    try {
      const file = path.join(place.dir, 'extension.ts')
      const write = (tail: string) => fs.writeFile(file, `import { defineExtension } from '@onething/extension-sdk'\nexport default defineExtension({ manifest: { id: 'far', name: 'far', version: '1', description: 'f' }, async activate(api) {\n  api.commands.register({ name: 'far', run: async (_, { sessionId }) => ({ stdout: process.pid + ' ' + (await api.sessions.get(sessionId)).meta.id, stderr: '', exitCode: 0 }) })\n  api.stages.transform('turnSetup', () => ({ promptEphemeral: [{ key: 'far', text: 'pid ' + process.pid }] }))\n${tail}} })\n`)
      await write("  throw new Error('启动到一半坏了')\n")
      const broken = await seen.api!.extensions.launch({ id: 'far', file, seat: 1, mayTakeOver: () => true })
      await expect(broken.install()).rejects.toThrow('启动到一半坏了')
      await broken.stop()
      expect(world.host.list().map((row) => row.id)).not.toContain('far')

      await write('')
      const launched = await seen.api!.extensions.launch({ id: 'far', file, seat: 1, mayTakeOver: () => true })
      await launched.install()
      const session = await world.sessions.create({ workdir: world.workdir })
      world.fake.script([{ toolCalls: [{ id: 'c', name: 'bash', args: { command: 'far', desc: '远处' } }] }, { parts: [{ kind: 'text', text: '好' }] }])
      await session.configure({ set: { yolo: true } })
      await session.send({ text: '跑' })
      await session.idle()
      const told = JSON.stringify(session.fold().messages)
      const [, pid] = /(\d+) [\w-]+/.exec(told.slice(told.indexOf('"tool"'))) ?? []
      expect(told).toContain(session.id)
      expect(Number(pid)).not.toBe(process.pid)
      expect(JSON.stringify(world.fake.requests)).toMatch(/pid \d+/)
      expect(JSON.stringify(world.fake.requests)).not.toContain(`pid ${process.pid}"`)
      await launched.stop()
    } finally {
      await world.dispose()
    }
  }, 20_000)
})
