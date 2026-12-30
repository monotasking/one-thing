import { execFileSync } from 'node:child_process'
import { promises as fs } from 'node:fs'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { systemClock } from '@onething/backend-next/clock'
import { buildWorld, type World } from '../../../session/__tests__/session-world.js'
import { externalExtension } from '../external-extension.js'

const worlds: World[] = []
afterEach(async () => { for (const world of worlds.splice(0)) await world.dispose() })

const open = async (): Promise<World> => {
  const world = await buildWorld({ extensions: [externalExtension], clock: systemClock as never })
  worlds.push(world)
  return world
}

const folder = (world: World, id: string): string => path.join(world.root, 'store', 'extensions', id)

async function put(world: World, id: string, files: Record<string, string>): Promise<void> {
  for (const [name, text] of Object.entries(files)) {
    const file = path.join(folder(world, id), name)
    await fs.mkdir(path.dirname(file), { recursive: true })
    await fs.writeFile(file, text)
  }
}

const source = (id: string, body: string, head = ''): string => `import { defineExtension } from '@onething/extension-sdk'\n${head}\nexport default defineExtension({ manifest: { id: '${id}', name: '${id}', version: '1.0.0', description: '${id}' }, activate(api) {\n${body}\n} })\n`
const guard = (reason: string): string => source('guard', `api.stages.transform('toolCall.before', ({ args }) => JSON.stringify(args).includes('--force') ? { veto: { by: 'guard', reason: '${reason}' } } : undefined)`)

type Answer = 'allow' | 'deny'

async function bash(world: World, command: string, answer?: Answer): Promise<{ text: string; asked: string[] }> {
  const session = await world.sessions.create({ workdir: world.workdir })
  await session.configure({ set: { yolo: true } })
  world.fake.script([{ toolCalls: [{ id: 'c', name: 'bash', args: { command, desc: command } }] }, { parts: [{ kind: 'text', text: '好' }] }])
  const asked: string[] = []
  await session.send({ text: '跑' })
  const done = session.idle()
  const state = { over: false }
  void done.then(() => { state.over = true })
  while (!state.over) {
    const waiting = session.fold().permissions.find((p) => p.decision === null)
    if (waiting !== undefined) {
      asked.push(waiting.title)
      if (answer === undefined) throw new Error(`没料到会问:${waiting.title}`)
      await session.respondPermission(waiting.requestId, answer)
    }
    await new Promise((resolve) => setTimeout(resolve, 10))
  }
  const call = session.fold().messages.flatMap((m) => (m.role === 'assistant' ? m.parts : [])).find((p) => p.kind === 'tool')
  return { text: JSON.stringify(call), asked }
}

const processesOf = (id: string): number => execFileSync('ps', ['-axo', 'command'], { encoding: 'utf8' }).split('\n').filter((line) => line.startsWith(`onething-extension ${id}`)).length

const until = async (check: () => boolean | Promise<boolean>, what: string): Promise<void> => {
  const deadline = Date.now() + 8_000
  while (!await check()) {
    if (Date.now() > deadline) throw new Error(`等不到:${what}`)
    await new Promise((resolve) => setTimeout(resolve, 20))
  }
}

const list = async (world: World): Promise<string> => (await bash(world, 'extension list')).text

describe('外部扩展', () => {
  it('没启用一行都不跑;YOLO 也弹卡;拒绝不跑,允许了马上生效;删掉放回要重新点头', async () => {
    const world = await open()
    const marker = path.join(world.root, 'ran')
    await put(world, 'guard', { 'extension.ts': `import { writeFileSync } from 'node:fs'\nwriteFileSync(${JSON.stringify(marker)}, '')\n${guard('不许强推')}` })
    expect(await list(world)).toContain('not enabled')
    const refused = await bash(world, 'extension enable guard', 'deny')
    expect(refused.asked[0]).toContain('启用扩展 guard(extension.ts)')
    expect(refused.text).toContain('did not allow')
    await expect(fs.stat(marker)).rejects.toThrow()

    expect((await bash(world, 'extension enable guard', 'allow')).text).toContain('running the files as they are now')
    expect((await bash(world, 'echo push --force')).text).toContain('不许强推')
    expect((await bash(world, 'echo ok')).text).not.toContain('不许强推')

    await fs.rm(folder(world, 'guard'), { recursive: true })
    await until(() => processesOf('guard') === 0, '进程停掉')
    await put(world, 'guard', { 'extension.ts': guard('不许强推') })
    await until(async () => (await list(world)).includes('not enabled'), '回到没启用')
    expect((await bash(world, 'echo push --force')).text).not.toContain('不许强推')
  }, 40_000)

  it('改被引用的文件不用重启;改坏了旧的接着跑,说得出哪行;修好就换', async () => {
    const world = await open()
    const uses = source('guard', `api.stages.transform('toolCall.before', () => ({ veto: { by: 'guard', reason: word } }))`, `import { word } from './word.js'`)
    await put(world, 'guard', { 'extension.ts': uses.replace("() => ({ veto", "({ args }) => !JSON.stringify(args).includes('blocked') ? undefined : ({ veto"), 'word.ts': `export enum Word { A = 'first' }\nexport const word: string = Word.A\n` })
    await bash(world, 'extension enable guard', 'allow')
    expect((await bash(world, 'echo blocked')).text).toContain('first')
    const file = path.join(folder(world, 'guard'), 'word.ts')
    expect((await bash(world, `printf "export const word = 'second'" > ${file}`)).text).toContain('running the files as they are now')
    expect((await bash(world, 'echo blocked')).text).toContain('second')
    const broken = await bash(world, `printf "export const word =" > ${file}`)
    expect(broken.text).toContain('still running the previous version')
    expect(broken.text).toContain('extensions/guard/word.ts:1')
    expect((await bash(world, 'echo blocked')).text).toContain('second')
    await fs.writeFile(file, `export const word = 'third'\n`)
    await until(async () => (await bash(world, 'echo blocked')).text.includes('third'), '自己换上新的')
    expect(processesOf('guard')).toBe(1)
  }, 60_000)

  it('skill 里教的都是真的:示例原样能拦下强推,表里的时机都会来,列出的接口都叫得通', async () => {
    const world = await open()
    const skill = await fs.readFile(new URL('../../skills/skills-extension-creator.md', import.meta.url), 'utf8')
    await put(world, 'no-force-push', { 'extension.ts': /```ts\n([^]*?)```/.exec(skill)![1] })
    await bash(world, 'extension enable no-force-push', 'allow')
    expect((await bash(world, 'git push --force')).text).toContain('Force pushing is not allowed here')

    await put(world, 'answers', { 'extension.ts': source('answers', /```ts\n(api\.[^]*?)```/.exec(skill)![1]) })
    await bash(world, 'extension enable answers', 'allow')
    await until(async () => /answered[^]*好/.test((await bash(world, 'extension log answers')).text), '第二个示例拿到回答')

    const moments = [...skill.matchAll(/^\| `([\w.]+)` \|/gm)].map(([, name]) => name)
    expect(moments).toEqual(['turnSetup', 'view', 'toolCall.before', 'toolCall.after', 'request.after', 'settle'])
    await put(world, 'tour', {
      'extension.ts': `import { defineExtension } from '@onething/extension-sdk'
export default defineExtension({
  manifest: { id: 'tour', name: 'tour', version: '1', description: 't', storage: { kinds: ['truth'] } },
  activate(api) {
    const seen: string[] = []
${moments.map((name) => `    api.stages.observe('${name}', () => { seen.push('${name}') })`).join('\n')}
    api.commands.register({ name: 'tour', run: async ({ args, stdin }, ctx) => {
      const { exitCode, stdout, stderr } = await api.process.run('echo', ['ran'], { cwd: '/', env: {}, timeoutMs: 5000 })
      const session = await api.sessions.get(ctx.sessionId)
      const all = await api.sessions.list()
      const messages = await api.sessions.messagesOnBranch(ctx.sessionId)
      const made = await api.sessions.create({ workdir: '/' })
      await api.sessions.rename(made.id, 'renamed')
      await api.sessions.notify(ctx.sessionId, { text: 'noticed' })
      const text = await api.sessions.textOf(ctx.sessionId, 'plain')
      await api.storage.writeJson('truth', 'a.json', { n: 1 })
      const kept = await api.storage.readJson('truth', 'a.json')
      api.log.info('toured', { args, stdin })
      api.onDispose(() => undefined)
      return { stdout: JSON.stringify({ exitCode, stdout, stderr, id: session.meta.id, many: JSON.stringify(all).length > 2, messages: messages.length, text, kept, seen }), stderr: '', exitCode: 0 }
    } })
  },
})
`,
    })
    await bash(world, 'extension enable tour', 'allow')
    const told = (await bash(world, 'tour')).text
    for (const part of ['ran', 'plain', 'turnSetup', 'view', 'toolCall.before', 'request.after']) expect(told).toContain(part)
    await until(async () => (await bash(world, 'extension log tour')).text.includes('toured'), '日志')
    const later = (await bash(world, 'tour')).text
    for (const moment of moments) expect(later).toContain(moment)
  }, 40_000)

  it('连错三次停掉时,在最近用的对话里给用户留一条通知,只留一条', async () => {
    const world = await open()
    await put(world, 'wrong', { 'extension.ts': source('wrong', `api.stages.observe('settle', () => { throw new Error('取错了') })`) })
    await bash(world, 'extension enable wrong', 'allow')
    const notices = async (): Promise<string[]> => (await Promise.all((await world.sessions.cards()).map(async ({ id }) => (await world.sessions.open(id)).fold().notices.map((notice) => notice.text)))).flat()
    await bash(world, 'echo 1')
    expect(await notices()).toEqual([])
    await bash(world, 'echo 2')
    await until(async () => (await notices()).length > 0, '通知')
    await bash(world, 'echo 3')
    const texts = await notices()
    expect(texts).toHaveLength(1)
    expect(texts[0]).toContain('扩展 wrong 出错,已经停掉')
    expect(texts[0]).toContain('取错了')
  }, 40_000)

  it('自己退出就重起,一分钟三次停下并说原因;死循环被结束;后端一直在', async () => {
    const world = await open()
    await put(world, 'crash', { 'extension.ts': source('crash', `api.stages.observe('settle', () => { setTimeout(() => { throw new Error('没人接的错') }, 0) })`) })
    await bash(world, 'extension enable crash', 'allow')
    await until(async () => (await list(world)).includes('没人接的错'), '停下并说原因')
    expect(processesOf('crash')).toBe(0)

    await put(world, 'spin', { 'extension.ts': source('spin', `api.commands.register({ name: 'spin', run: () => { for (;;) {} } })`) })
    await bash(world, 'extension enable spin', 'allow')
    const session = await world.sessions.create({ workdir: world.workdir })
  await session.configure({ set: { yolo: true } })
    world.fake.script([{ toolCalls: [{ id: 'c', name: 'bash', args: { command: 'spin', desc: '转' } }] }])
    await session.send({ text: '跑' })
    await new Promise((resolve) => setTimeout(resolve, 800))
    session.abort('user')
    await until(async () => (await list(world)).includes('Extension spin is running'), '死循环结束后重起')
    expect((await bash(world, 'echo alive')).text).toContain('alive')
  }, 60_000)
})
