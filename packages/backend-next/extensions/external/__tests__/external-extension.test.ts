import { execFileSync } from 'node:child_process'
import { promises as fs } from 'node:fs'
import http from 'node:http'
import type { AddressInfo } from 'node:net'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { defineExtension as defineOutside } from '@onething/extension-sdk'
import { systemClock } from '@onething/backend-next/clock'
import { externalContract, type ExternalListing } from '@onething/contract/external'
import { REMOTE_STAGES } from '@onething/contract/extension-protocol'
import { settingsContract } from '@onething/contract/settings'
import { Client, Transport } from '@onething/client-next/client-next'
import { autoTitleExtension } from '../../auto-title/auto-title-extension.js'
import { skillsExtension } from '../../skills/skills-extension.js'
import { buildWorld, type World } from '../../../session/__tests__/session-world.js'
import { EXTERNAL_API_TOPICS } from '../external-api.js'
import { externalExtension } from '../external-extension.js'
import { bash, examples, folder, processesOf, put, SKILL, source, textAt, until } from './external-world.js'

const worlds: World[] = []
afterEach(async () => { for (const world of worlds.splice(0)) await world.dispose() })

const open = async (more: NonNullable<Parameters<typeof buildWorld>[0]>['extensions'] = []): Promise<World> => {
  const world = await buildWorld({ extensions: [externalExtension, ...more], clock: systemClock as never })
  worlds.push(world)
  return world
}

const guard = (reason: string): string => source('guard', `api.stages.transform('toolCall.before', ({ args }) => JSON.stringify(args).includes('--force') ? { veto: { by: 'guard', reason: '${reason}' } } : undefined)`)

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

  it('说明和接口文档里的每段例子照抄都起得来', async () => {
    const world = await open([autoTitleExtension])
    const all = await examples()
    expect([...all.keys()].sort()).toEqual(['acme', 'delegate', 'lend', 'my-api', 'my-title', 'no-force-push', 'odd', 'rain', 'read-only', 'snap', 'terms'])
    for (const [id, code] of all) {
      await put(world, id, { 'extension.ts': code })
      expect((await bash(world, `extension enable ${id}`, 'allow')).text).toContain(`Extension ${id} is ${code.includes('provides:') ? 'enabled and loads without errors' : 'running'}`)
    }

    expect((await bash(world, 'git push --force')).text).toContain('Force pushing is not allowed here')
    expect(JSON.stringify(world.fake.requests.at(-1)!.messages)).toContain('The weather key is missing.')

    execFileSync('git', ['init', '-q'], { cwd: world.workdir })
    execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', 'commit', '-q', '--allow-empty', '-m', 'first'], { cwd: world.workdir })
    await fs.writeFile(path.join(world.workdir, 'note.txt'), 'kept line\n')
    execFileSync('git', ['add', '-N', 'note.txt'], { cwd: world.workdir })
    const saved = (await bash(world, 'snap save before')).text
    expect(await fs.readFile(/(\/[^"\\]*before\.patch)/.exec(saved)![1], 'utf8')).toContain('+kept line')
    expect((await bash(world, 'snap list')).text).toContain('before.patch')
    expect((await bash(world, 'snap drop before', 'allow', false)).asked).toContain('Delete the snapshot before')
    expect((await bash(world, 'snap list')).text).not.toContain('before.patch')
    await bash(world, 'snap save again')
    expect((await bash(world, 'snap drop again')).text).toContain('Deleted again')

    const session = await world.sessions.create({ workdir: world.workdir })
    await session.configure({ set: { yolo: true } })
    world.fake.script([
      { toolCalls: [{ id: 'c', name: 'bash', args: { command: 'delegate what is it' } }] },
      { parts: [{ kind: 'text', text: '另一个会话的回答' }] },
      { parts: [{ kind: 'text', text: '好' }] },
    ])
    await session.send({ text: '派出去' })
    await session.idle()
    const call = session.fold().messages.flatMap((m) => (m.role === 'assistant' ? m.parts : [])).find((p) => p.kind === 'tool')
    expect(JSON.stringify(call)).toContain('另一个会话的回答')
  }, 60_000)

  it('extension api:目录、每一块原样印出来;tools 是这个会话此刻的工具和参数;写错名字给目录', async () => {
    const world = await open()
    const index = await textAt('../external-api.md')
    const inSkill = [...(await textAt(SKILL)).split('## Moments')[0].matchAll(/^\| `(\w+)` \|/gm)].map(([, name]) => name)
    expect([...index.matchAll(/^- `(\w+)`:/gm)].map(([, name]) => name)).toEqual([...EXTERNAL_API_TOPICS, 'tools'])
    expect([...inSkill].sort()).toEqual([...EXTERNAL_API_TOPICS, 'tools'].sort())
    const generated = (await fs.readdir(new URL('..', import.meta.url))).flatMap((file) => /^external-api-(?!notes)(.+)\.md$/.exec(file)?.[1] ?? [])
    expect(generated.sort()).toEqual([...EXTERNAL_API_TOPICS].sort())

    const printedBy = async (command: string): Promise<string> => {
      const file = path.join(world.workdir, 'page.txt')
      await bash(world, `${command} > ${file} 2>&1`)
      return fs.readFile(file, 'utf8')
    }
    expect(await printedBy('extension api')).toBe(index.trimEnd() + '\n')
    for (const topic of EXTERNAL_API_TOPICS) expect(await printedBy(`extension api ${topic}`)).toBe(`${(await textAt(`../external-api-${topic}.md`)).trimEnd()}\n`)
    expect((await bash(world, 'extension api providers')).text).toContain('needsKey')

    const tools = await printedBy('extension api tools')
    const offered = world.fake.requests.at(-1)!.tools
    expect([...tools.matchAll(/^## (.+)$/gm)].map(([, name]) => name)).toEqual(offered.map(({ name }) => name))
    expect(tools).toContain('"command"')
    expect(await printedBy('extension api nothing')).toMatch(/There is no page nothing\.[^]*- `providers`/)
  }, 40_000)

  it('说明里列的时机一个不少、都会来,列出的接口都叫得通', async () => {
    const world = await open()
    const moments = [...(await textAt(SKILL)).split('## Moments')[1].matchAll(/^\| `([\w.]+)` \|/gm)].map(([, name]) => name)
    expect([...moments].sort()).toEqual([...REMOTE_STAGES].sort())
    await put(world, 'tour', {
      'extension.ts': `import { defineExtension } from '@onething/extension-sdk'
export default defineExtension({
  manifest: { id: 'tour', name: 'tour', version: '1', description: 't', storage: { kinds: ['truth'] } },
  activate(api) {
    const seen: string[] = []
${moments.map((name) => `    api.stages.${name === 'contribute' ? 'transform' : name === 'compact' ? 'answer' : 'observe'}('${name}', ${name === 'compact' ? '{ at: 0 }, ' : ''}() => { seen.push('${name}') })`).join('\n')}
    api.commands.register({ name: 'tour', run: async ({ args, stdin }, ctx) => {
      const { exitCode, stdout, stderr } = await api.process.run('echo', ['ran'], { cwd: '/', env: {}, timeoutMs: 5000 })
      const session = await api.sessions.get(ctx.sessionId)
      const all = await api.sessions.list()
      const messages = await api.sessions.messagesOnBranch(ctx.sessionId)
      const made = await api.sessions.create({ workdir: '/' })
      await api.sessions.rename(made.id, 'renamed')
      await api.sessions.notify(ctx.sessionId, { text: 'noticed' })
      api.sessions.invalidate(ctx.sessionId)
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

  it('只读模式(skill 里的例子)两种通道都一样:开了工具就没了、模型读得到那句话,关了就回来', async () => {
    const code = (await examples()).get('read-only')!
    const body = /activate\(api\) \{\n([^]*)\n {2}\},/.exec(code)![1]
    const inMemory = defineOutside({ manifest: { id: 'read-only', name: '只读', version: '1', description: '' }, activate: new Function('api', body.replace('let readOnly', 'var readOnly')) as never })
    const memory = await buildWorld({ extensions: [externalExtension, inMemory as never], clock: systemClock as never })
    const separate = await open()
    worlds.push(memory)
    await put(separate, 'read-only', { 'extension.ts': code })
    await bash(separate, 'extension enable read-only', 'allow')
    expect([processesOf('read-only')]).toEqual([1])
    for (const world of [memory, separate]) {
      await bash(world, 'read-only on')
      await bash(world, 'true')
      const on = world.fake.requests.at(-1)!
      expect(on.tools.map(({ name }) => name)).not.toContain('edit')
      expect(on.tools.map(({ name }) => name)).toContain('bash')
      expect(JSON.stringify(on.messages)).toContain('Read-only mode')
      await bash(world, 'read-only off')
      await bash(world, 'true')
      expect(world.fake.requests.at(-1)!.tools.map(({ name }) => name)).toContain('edit')
    }
  }, 40_000)

  it('一个文件夹装齐(skill 里的例子):同时记两条都在,消息里提到就告诉模型,没提到不说,重新加载也还在', async () => {
    const world = await open()
    const skill = await textAt(SKILL)
    const part = skill.slice(skill.indexOf('## Both in one folder'))
    const code = /```ts\n([^]*?)```/.exec(part)![1]
    await put(world, 'terms', { 'extension.ts': code, 'SKILL.md': /```md\n([^]*?)```/.exec(part)![1] })
    await bash(world, 'extension enable terms', 'allow')
    const others = Array.from({ length: 7 }, (_, at) => `T${at}`)
    await bash(world, `terms add SLA "Answer within 4 hours" & ${others.map((term) => `terms add ${term} "means ${term}" &`).join(' ')} wait`)
    const keepsAll = async (): Promise<void> => {
      const listed = (await bash(world, 'terms list')).text
      for (const meaning of ['Answer within 4 hours', ...others.map((term) => `means ${term}`)]) expect(listed).toContain(meaning)
    }
    await keepsAll()
    const hears = async (text: string): Promise<string> => {
      const session = await world.sessions.create({ workdir: world.workdir })
      world.fake.script([{ parts: [{ kind: 'text', text: '好' }] }])
      await session.send({ text })
      await session.idle()
      return JSON.stringify(world.fake.requests.at(-1)!.messages)
    }
    expect(await hears('SLA 是多少')).toContain('SLA: Answer within 4 hours')
    expect(await hears('你好')).not.toContain('Answer within 4 hours')
    await put(world, 'terms', { 'extension.ts': `${code}\n` })
    await bash(world, 'extension reload terms')
    await keepsAll()
    expect(await hears('SLA 是多少')).toContain('SLA: Answer within 4 hours')
  }, 40_000)

  it('模型和服务商(文档里的例子)在单独的进程里也通:接一家自己收发的,再把 onething 的模型从扩展开的端口一段段给出去', async () => {
    const world = await open()
    const all = await examples()
    const asked: string[] = []
    const vendor = http.createServer((request, response) => {
      asked.push(String(request.headers['x-key']))
      if (request.headers['x-key'] !== 'good') return void response.writeHead(401).end('bad key')
      response.write('一段')
      setTimeout(() => { response.end('两段') }, 60)
    })
    await new Promise<void>((resolve) => { vendor.listen(0, '127.0.0.1', resolve) })
    try {
      await put(world, 'odd', { 'extension.ts': all.get('odd')!.replace('https://api.odd.example', `http://127.0.0.1:${(vendor.address() as AddressInfo).port}`) })
      await put(world, 'acme', { 'extension.ts': all.get('acme')! })
      await put(world, 'lend', { 'extension.ts': all.get('lend')! })
      for (const id of ['odd', 'acme', 'lend']) await bash(world, `extension enable ${id}`, 'allow')
      const key = await world.credentials.of('default').add({ providerId: 'odd', secret: 'bad' })
      await until(() => world.providers.get('default', 'odd').configuration() === 'configured', '钥匙生效')
      const told = (await bash(world, 'lend')).text
      expect(told).toContain('odd-1')
      expect(told).not.toContain('acme')
      const url = /http:\/\/127\.0\.0\.1:\d+/.exec(told)![0]
      const bearer = /[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}/.exec(told.slice(told.indexOf(url)))![0]
      expect((await fetch(url, { method: 'POST', body: '{}' })).status).toBe(401)
      const read = async (model: string): Promise<{ text: string; pieces: number }> => {
        const pieces: string[] = []
        const [providerId, modelId] = model.split('/')
        const response = await fetch(url, { method: 'POST', headers: { authorization: `Bearer ${bearer}` }, body: JSON.stringify({ providerId, modelId, text: 'hi' }) })
        for await (const bytes of response.body!) pieces.push(Buffer.from(bytes).toString())
        return { text: pieces.join(''), pieces: pieces.length }
      }
      expect((await read('odd/odd-1')).text).toBe('failed: 401\n')
      await world.credentials.of('default').remove(key.id)
      await world.credentials.of('default').add({ providerId: 'odd', secret: 'good' })
      await until(async () => (await read('odd/odd-1')).text.includes('一段'), '换了钥匙')
      const answer = await read('odd/odd-1')
      expect(answer.text).toBe('一段两段\nstop, 0 tokens\n')
      expect(answer.pieces).toBeGreaterThan(1)
      expect(asked).toContain('bad')

      await put(world, 'asks', { 'extension.ts': source('asks', `api.commands.register({ name: 'asks', run: async () => {
  const events = []
  for await (const event of api.models.stream({ providerId: 'fake', modelId: 'fake-1', purpose: 'test', messages: [{ id: '1', role: 'user', content: [{ kind: 'text', text: 'hi' }] }], tools: [{ name: 'add', description: 'Adds', inputSchema: { type: 'object' } }] })) events.push(event)
  return { stdout: JSON.stringify(events), stderr: '', exitCode: 0 }
} })`) })
      await bash(world, 'extension enable asks', 'allow')
      const asker = await world.sessions.create({ workdir: world.workdir })
      await asker.configure({ set: { yolo: true } })
      world.fake.script([{ toolCalls: [{ id: 'c', name: 'bash', args: { command: 'asks' } }] }, { toolCalls: [{ id: 'c9', name: 'add', args: { a: 1 } }] }, { parts: [{ kind: 'text', text: '好' }] }])
      await asker.send({ text: '问' })
      await asker.idle()
      expect(JSON.stringify(asker.fold())).toMatch(/c9[^]*add[^]*toolCall/)

      const session = await world.sessions.create({ workdir: world.workdir })
      await session.configure({ set: { model: { providerId: 'odd', modelId: 'odd-1' } } })
      await session.send({ text: '你好' })
      await session.idle()
      expect(JSON.stringify(session.fold().messages.at(-1))).toContain('一段两段')
      for (const id of ['odd', 'acme', 'lend']) await bash(world, `extension disable ${id}`)
      await until(() => !world.providers.has('default', 'odd') && !world.providers.has('default', 'acme'), '撤掉')
      await expect(read('fake/fake-1')).rejects.toThrow()
      await session.send({ text: '还在吗' })
      await session.idle()
      expect(JSON.stringify(session.fold())).toContain('请换一个模型')
    } finally {
      vendor.closeAllConnections()
      vendor.close()
    }
  }, 40_000)

  it('extension reload:文件没变也停旧起新,不弹卡,次序不变;没启用的不能靠它启用;不带名字就是全部', async () => {
    const world = await open()
    const says = (id: string): string => source(id, `api.stages.transform('contribute', () => ({ system: [{ id: '${id}', text: '${id} ' + process.pid }], tools: { set: ['${id === 'aa' ? 'read' : 'write'}', 'bash'] } }))`)
    for (const id of ['bb', 'aa']) {
      await put(world, id, { 'extension.ts': says(id) })
      expect((await bash(world, `extension reload ${id}`)).text).toContain('is not enabled')
      await bash(world, `extension enable ${id}`, 'allow')
    }
    const now = async (): Promise<{ aa: string; bb: string; tools: string[] }> => {
      await bash(world, 'true')
      const { system, tools } = world.fake.requests.at(-1)!
      return { aa: /aa (\d+)/.exec(system)![1], bb: /bb (\d+)/.exec(system)![1], tools: tools.map(({ name }) => name).filter((name) => name === 'read' || name === 'write') }
    }
    const first = await now()
    expect(first.tools).toEqual(['read'])
    const reloaded = await bash(world, 'extension reload bb')
    expect(reloaded).toMatchObject({ asked: [] })
    expect(reloaded.text).toContain('running the files as they are now')
    const second = await now()
    expect([second.aa === first.aa, second.bb === first.bb, second.tools]).toEqual([true, false, ['read']])
    await bash(world, 'extension reload')
    const third = await now()
    expect([third.aa === second.aa, third.bb === second.bb, third.tools]).toEqual([false, false, ['read']])
    const again = await world.reopen()
    worlds.splice(worlds.indexOf(world), 1, again)
    await until(async () => (await list(again)).match(/is running/g)?.length === 2, '重启后都起来')
    await bash(again, 'true')
    expect(again.fake.requests.at(-1)!.tools.map(({ name }) => name)).toContain('read')
    expect(again.fake.requests.at(-1)!.tools.map(({ name }) => name)).not.toContain('write')
  }, 60_000)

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

  const openPanel = async (from?: World) => {
    const world = await (from?.reopen() ?? buildWorld({ extensions: [externalExtension, skillsExtension], clock: systemClock as never, http: true }))
    if (from !== undefined) worlds.splice(worlds.indexOf(from), 1)
    worlds.push(world)
    const client = new Client(new Transport({ baseUrl: world.address!.baseUrl, token: world.address!.token }))
    return { world, panel: client.of(externalContract), settings: client.of(settingsContract) }
  }
  const WEATHER = `import { defineExtension, z } from '@onething/extension-sdk'
export default defineExtension({
  manifest: {
    id: 'weather', name: '天气', version: '1', description: '报天气',
    settings: { version: 1, schema: z.object({ city: z.string().default('北京').meta({ title: '城市', description: '查哪里' }), days: z.number().int().min(1).max(7).default(3).meta({ title: '天数' }), unit: z.enum(['c', 'f']).default('c') }) },
    secrets: [{ name: 'WEATHER_KEY', title: '天气密钥' }],
  },
  async activate(api) {
    const key = await api.secrets.get('WEATHER_KEY')
    const undeclared = await api.secrets.get('OTHER').catch((err: Error) => err.message)
    api.commands.register({ name: 'weather', run: async () => ({ stdout: JSON.stringify({ key, undeclared, ...api.settings.get() }), stderr: '', exitCode: 0 }) })
  },
})
`

  it('设置页那一面:开关、名字、设置、密钥、报错、重新加载都在;停掉和重开以后名字与密钥还在;变了才喊', async () => {
    const { world, panel, settings } = await openPanel()
    const heard: unknown[] = []
    world.signals.on('external.changed', () => heard.push(1))
    const only = ({ extensions }: ExternalListing) => extensions[0]
    await put(world, 'weather', { 'extension.ts': WEATHER })
    expect(only(await panel.queries.list({}))).toMatchObject({ id: 'weather', name: null, state: 'not-enabled', files: ['extension.ts'], fileCount: 1, secrets: [] })
    await expect(panel.commands.setEnabled({ id: 'ghost', enabled: true })).rejects.toMatchObject({ code: 'EXTERNAL_NOT_FOUND' })
    await expect(panel.commands.reload({ id: 'weather' })).rejects.toMatchObject({ code: 'EXTERNAL_NOT_ENABLED' })

    const secret = { name: 'WEATHER_KEY', title: '天气密钥', description: null, filled: false }
    expect(only(await panel.commands.setEnabled({ id: 'weather', enabled: true }))).toMatchObject({ name: '天气', description: '报天气', state: 'running', problem: null, secrets: [secret] })
    const section = await settings.queries.get({ id: 'weather', spaceId: 'default' })
    expect(section.value).toEqual({ city: '北京', days: 3, unit: 'c' })
    expect(section.schema).toMatchObject({ properties: { city: { type: 'string', title: '城市', description: '查哪里' }, days: { type: 'integer', minimum: 1, maximum: 7 }, unit: { enum: ['c', 'f'] } } })
    await expect(settings.commands.patch({ id: 'weather', patch: { days: 99 } })).rejects.toMatchObject({ code: 'SETTINGS_INVALID' })
    await settings.commands.patch({ id: 'weather', patch: { city: '上海' } })

    await expect(panel.commands.setSecret({ id: 'weather', name: 'OTHER', value: 'x' })).rejects.toMatchObject({ code: 'EXTERNAL_SECRET_UNKNOWN' })
    const filled = await panel.commands.setSecret({ id: 'weather', name: 'WEATHER_KEY', value: 'sesame' })
    expect(only(filled)).toMatchObject({ state: 'running', secrets: [{ ...secret, filled: true }] })
    expect(JSON.stringify(filled)).not.toContain('sesame')
    const said = (await bash(world, 'weather')).text
    for (const piece of ['sesame', '上海', 'secrets 里没有 OTHER']) expect(said).toContain(piece)

    await put(world, 'weather', { 'extension.ts': 'export default 1 +' })
    await until(async () => only(await panel.queries.list({})).state === 'kept-old', '改坏了')
    expect(only(await panel.queries.list({})).problem).toContain('extension.ts')
    await put(world, 'weather', { 'extension.ts': WEATHER })
    await until(async () => only(await panel.queries.list({})).state === 'running', '修好了')

    expect(only(await panel.commands.setEnabled({ id: 'weather', enabled: false }))).toMatchObject({ name: '天气', state: 'not-enabled', secrets: [{ ...secret, filled: true }] })
    expect((await settings.queries.list({})).map(({ id }) => id)).not.toContain('weather')
    expect(processesOf('weather')).toBe(0)
    await until(() => heard.length >= 4, '喊过')

    const again = await openPanel(world)
    expect(only(await again.panel.queries.list({}))).toMatchObject({ name: '天气', state: 'not-enabled', secrets: [{ filled: true }] })
    await again.panel.commands.setEnabled({ id: 'weather', enabled: true })
    expect((await again.settings.queries.get({ id: 'weather', spaceId: 'default' })).value).toMatchObject({ city: '上海' })
    expect(only(await again.panel.commands.clearSecret({ id: 'weather', name: 'WEATHER_KEY' }))).toMatchObject({ state: 'running', secrets: [{ filled: false }] })
    await again.world.host.settled()
    const quiet: unknown[] = []
    again.world.signals.on('external.changed', () => quiet.push(1))
    await again.panel.commands.reload({ id: 'weather' })
    expect(quiet).toEqual([])
    await fs.rm(folder(again.world, 'weather'), { recursive: true })
    await bash(again.world, 'echo extensions')
    await until(async () => (await again.panel.queries.list({})).extensions.length === 0 && processesOf('weather') === 0, '删掉了')
  }, 60_000)

  it('设置写得不对说得清:有一格没有缺省值、按空间分', async () => {
    const { world, panel } = await openPanel()
    const problemOf = async (settings: string): Promise<string | null> => {
      await put(world, 'odd', { 'extension.ts': WEATHER.replace("id: 'weather'", "id: 'odd'").replace(/settings: .*/, `settings: ${settings},`) })
      return (await panel.commands.setEnabled({ id: 'odd', enabled: true })).extensions[0].problem
    }
    expect(await problemOf('{ version: 1, schema: z.object({ city: z.string() }) }')).toContain('.default')
    expect(await problemOf("{ version: 1, scope: 'space', schema: z.object({}) }")).toContain('scope')
  }, 30_000)

  it('一个文件夹装齐:扩展的文件夹里放一份 SKILL.md,带程序的就又是动态工具;写完当场告诉模型', async () => {
    const { world } = await openPanel()
    await put(world, 'combo', { 'extension.ts': guard('不许').replaceAll('guard', 'combo'), 'run.sh': '#!/bin/sh\necho from-combo\n' })
    const file = path.join(folder(world, 'combo'), 'SKILL.md')
    const text = '---\nname: combo\ndescription: says from-combo\nmetadata:\n  onething-command: run.sh\n---\nRun it.\n'
    const wrote = await bash(world, `printf '%s' ${JSON.stringify(text).replaceAll('\\n', '\n')} > ${file}`, 'allow')
    expect(wrote.text).toContain('Extension combo is not enabled')
    expect(wrote.text).toContain('combo is now a command in bash')
    const ran = await bash(world, 'combo', 'allow')
    expect(ran.text).toContain('from-combo')
    expect((await bash(world, 'extension list')).text).toContain('combo is not enabled')
  }, 30_000)
})
