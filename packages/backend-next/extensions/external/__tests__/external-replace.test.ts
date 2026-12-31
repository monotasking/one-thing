import { promises as fs } from 'node:fs'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { systemClock } from '@onething/backend-next/clock'
import { buildWorld, type World } from '../../../session/__tests__/session-world.js'
import { autoTitleExtension } from '../../auto-title/auto-title-extension.js'
import { BUILTIN_EXTENSIONS } from '../../builtin-extensions.js'
import { gitExtension } from '../../git/git-extension.js'
import { externalExtension } from '../external-extension.js'
import { bash, examples, folder, processesOf, put, textAt, until } from './external-world.js'

const worlds: World[] = []
afterEach(async () => { for (const world of worlds.splice(0)) await world.dispose() })

const titler = (id: string, title: string, { replaces = ['auto-title'], extra = '', body = '' }: { replaces?: readonly string[]; extra?: string; body?: string } = {}): string => `import { defineExtension } from '@onething/extension-sdk'
export default defineExtension({
  manifest: { id: '${id}', name: '${id}', version: '1.0.0', description: '', replaces: ${JSON.stringify(replaces)}${extra} },
  activate(api) {
    ${body}
    api.stages.transform('turnSetup', async ({ isFirstInSession, sessionId }) => {
      if (isFirstInSession) await api.sessions.rename(sessionId, '${title}')
    })
  },
})
`

async function open(): Promise<World> {
  const world = await buildWorld({ clock: systemClock as never, extensions: [gitExtension, externalExtension, autoTitleExtension] })
  worlds.push(world)
  return world
}

async function reopened(world: World): Promise<World> {
  const again = await world.reopen()
  worlds.splice(worlds.indexOf(world), 1, again)
  return again
}

async function titled(world: World): Promise<readonly string[]> {
  const session = await world.sessions.create({ workdir: world.workdir })
  world.fake.respond(({ tools }) => ({ parts: [{ kind: 'text', text: tools.length === 0 ? '自带起的' : '好' }] }))
  await session.send({ text: '帮我看看天气' })
  await session.idle()
  await until(() => session.fold().meta.title !== null, '有标题')
  await world.host.settled()
  return (await session.records()).flatMap((record) => (record.type === 'session/renamed' ? [String(record.data.title)] : []))
}

const row = (world: World, id: string) => world.host.list().find((one) => one.id === id)!

describe('换掉一整只自带扩展', () => {
  it('启用后只起一次标题;重启后仍然对;关掉后自带的回来', async () => {
    const world = await open()
    expect(await titled(world)).toEqual(['自带起的'])
    await put(world, 'my-title', { 'extension.ts': titler('my-title', '我起的') })
    const enabled = await bash(world, 'extension enable my-title', 'allow')
    expect(enabled.asked).toEqual([expect.stringContaining('启用扩展 my-title'), expect.stringContaining('换掉自带的「自动标题」')])
    expect(enabled.text).toContain('Extension my-title is running')
    expect(row(world, 'auto-title')).toMatchObject({ status: 'inactive', replacedBy: { id: 'my-title', name: 'my-title' } })
    expect(await titled(world)).toEqual(['我起的'])
    const again = await reopened(world)
    await until(() => row(again, 'my-title')?.status === 'active', '重启后起来')
    expect(await titled(again)).toEqual(['我起的'])
    expect(row(again, 'auto-title')).toMatchObject({ status: 'inactive', replacedBy: { id: 'my-title' } })
    await bash(again, 'extension disable my-title')
    expect(row(again, 'auto-title')).toMatchObject({ status: 'active', replacedBy: null })
    expect(await titled(again)).toEqual(['自带起的'])
  }, 60_000)

  it('没答应:它不跑,自带的照旧;改文件时才加上的一样要问,旧的那版接着跑', async () => {
    const world = await open()
    await put(world, 'my-title', { 'extension.ts': titler('my-title', '我起的', { replaces: [] }) })
    await bash(world, 'extension enable my-title', 'allow')
    await put(world, 'my-title', { 'extension.ts': titler('my-title', '新版') })
    await until(async () => (await bash(world, 'extension list')).text.includes('wants to replace the built-in auto-title'), '说要用户答应')
    expect((await bash(world, 'extension list')).text).toContain('still running the previous version')
    expect(row(world, 'auto-title').status).toBe('active')
    const refused = await bash(world, 'extension enable my-title', 'deny')
    expect(refused.asked).toHaveLength(1)
    expect(refused.text).toContain('wants to replace')
    expect((await bash(world, 'extension enable my-title', 'allow')).text).toContain('is running the files as they are now')
    expect(await titled(world)).toEqual(['新版'])
    await bash(world, 'extension disable my-title')
    expect((await bash(world, 'extension enable my-title', 'allow')).asked).toHaveLength(2)
  }, 60_000)

  it('意外退出又起来:中间自带的不回来;一分钟退三次停掉了才回来', async () => {
    const world = await open()
    await put(world, 'my-title', { 'extension.ts': titler('my-title', '我起的', { body: `setInterval(() => { if (existsSync(${JSON.stringify(path.join(world.root, 'quit'))})) process.exit(3) }, 20)` }).replace('export default', `import { existsSync } from 'node:fs'\nexport default`) })
    await bash(world, 'extension enable my-title', 'allow')
    const seen = new Set<string>()
    const watching = setInterval(() => { seen.add(`${row(world, 'auto-title').status}/${row(world, 'my-title')?.status ?? 'gone'}`) }, 1)
    const pid = processesOf('my-title')
    expect(pid).toBe(1)
    await fs.writeFile(path.join(world.root, 'quit'), '')
    await until(() => processesOf('my-title') === 0, '退出')
    await fs.rm(path.join(world.root, 'quit'))
    await until(() => processesOf('my-title') === 1 && row(world, 'my-title')?.status === 'active', '又起来')
    clearInterval(watching)
    expect([...seen].filter((state) => state.startsWith('active'))).toEqual([])
    await fs.writeFile(path.join(world.root, 'quit'), '')
    await until(() => row(world, 'auto-title').status === 'active', '停掉后回来')
    expect(await titled(world)).toEqual(['自带起的'])
  }, 60_000)

  it('两只抢同一只:后启用的生效,先启用的停下并写明原因;重启、全部重新加载都不翻回来;重新启用才换回来', async () => {
    const world = await open()
    for (const id of ['title-a', 'title-b']) {
      await put(world, id, { 'extension.ts': titler(id, id) })
      await bash(world, `extension enable ${id}`, 'allow')
    }
    expect((await bash(world, 'extension list')).text).toContain('后启用的 title-b 生效')
    expect(await titled(world)).toEqual(['title-b'])
    await bash(world, 'extension reload')
    await put(world, 'title-a', { 'extension.ts': titler('title-a', 'a 改过') })
    await bash(world, 'extension list')
    expect(await titled(world)).toEqual(['title-b'])
    const again = await reopened(world)
    await until(() => row(again, 'title-b')?.status === 'active', '重启后起来')
    expect(await titled(again)).toEqual(['title-b'])
    await bash(again, 'extension enable title-a')
    expect(await titled(again)).toEqual(['a 改过'])
    await bash(again, 'extension disable title-a')
    expect(row(again, 'auto-title').status).toBe('active')
  }, 60_000)

  it('文档里写着能换的几只,在整份自带名单里真能换;例子照抄能用', async () => {
    const line = /^- Can be replaced: (.*?)\. /m.exec(await textAt('../external-api-manifest.md'))![1]
    const replaceable = [...line.matchAll(/`([a-z-]+)` \(/g)].map(([, id]) => id)
    expect(replaceable).toContain('auto-title')
    const world = await buildWorld({ clock: systemClock as never, extensions: [...BUILTIN_EXTENSIONS] })
    worlds.push(world)
    await put(world, 'my-title', { 'extension.ts': (await examples()).get('my-title')! })
    await bash(world, 'extension enable my-title', 'allow')
    expect(await titled(world)).toEqual(['帮我看看天气'])
    await bash(world, 'extension disable my-title')
    await put(world, 'takes-all', { 'extension.ts': titler('takes-all', 'x', { replaces: replaceable }) })
    expect((await bash(world, 'extension enable takes-all', 'allow')).text).toContain('Extension takes-all is running')
    for (const id of replaceable) expect(row(world, id)).toMatchObject({ status: 'inactive', replacedBy: { id: 'takes-all' } })
  }, 60_000)

  it('换不了的说得出原因;起不来的不会把自带的带走', async () => {
    const world = await open()
    for (const [replaces, extra, reason] of [
      [['nope'], '', 'replaces 里的 nope 不是自带的扩展'],
      [['external'], '', '扩展都靠它来跑'],
      [['git'], '', '界面要用它的接口'],
      [['auto-title'], `, provides: { provider: { id: 'wrong', name: 'w', models: [{ id: 'm' }] } }`, 'replaces 和 provides 不能一起写'],
    ] as const) {
      await put(world, 'wrong', { 'extension.ts': titler('wrong', 'x', { replaces, extra }) })
      expect((await bash(world, 'extension enable wrong', 'allow')).text).toContain(reason)
      await bash(world, 'extension disable wrong')
    }
    await put(world, 'wrong', { 'extension.ts': titler('wrong', 'x', { body: `throw new Error('坏了')` }) })
    expect((await bash(world, 'extension enable wrong', 'allow')).text).toContain('坏了')
    expect(row(world, 'auto-title')).toMatchObject({ status: 'active', replacedBy: null })
    await fs.rm(folder(world, 'wrong'), { recursive: true })
  }, 60_000)
})
