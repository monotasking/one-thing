import { promises as fs } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { afterEach, describe, expect, it } from 'vitest'
import type { ToolResultData } from '@onething/contract/stages'
import { noopLogger } from '@onething/backend-next/logging'
import { Tool, type ToolContext } from '@onething/backend-next/toolkit'
import { buildWorld, type World } from '../../session/__tests__/session-world.js'
import { nodeFileAccess } from '../extension-files.js'
import { defineExtension } from '../extension-host.js'
import { BUNDLED_TEXTS_DIR, TEXTS_DIR_ENV, defaultTextsRoot, fillText, loadTexts, textSections } from '../extension-texts.js'

const greeter = defineExtension({
  manifest: { id: 'greeter', name: 'greeter', version: '0', description: 'greeter', texts: ['greeter-rules.md'] },
  activate(api) {
    api.stages.transform('environment', () => ({ promptSystem: [{ id: 'greeter', text: api.texts.get('greeter-rules.md'), order: 0 }] }))
  },
})

class EchoTool extends Tool<{ readonly text: string }> {
  readonly id = 'echo_words'
  readonly textFile = 'echoer-tool.md'
  readonly textValues = { limit: 3 }
  readonly inputSchema = { type: 'object', properties: { text: { type: 'string' } }, required: ['text'] }
  readonly effects: readonly string[] = []
  parse(args: unknown): { readonly text: string } { return { text: this.requireString(args, 'text') } }
  run(args: { readonly text: string }, ctx: ToolContext): Promise<ToolResultData> { return Promise.resolve({ text: ctx.text('result echoed', { text: args.text }) }) }
}

const echoer = defineExtension({
  manifest: { id: 'echoer', name: 'echoer', version: '0', description: 'echoer', texts: ['echoer-tool.md'] },
  activate(api) {
    api.tools.register(new EchoTool())
  },
})

async function writeEchoerText(root: string, description: string): Promise<void> {
  const dir = path.join(root, 'extensions', 'echoer')
  await fs.mkdir(dir, { recursive: true })
  await fs.writeFile(path.join(dir, 'echoer-tool.md'), `# description\n${description}\n\n# usage\n一次最多回显 {{limit}} 个字。\n\n# param text\n要回显的字\n\n# result echoed\n回显:{{text}}\n`)
}

const worlds: World[] = []
afterEach(async () => { for (const world of worlds.splice(0)) await world.dispose() })

async function tempDir(): Promise<string> {
  return fs.mkdtemp(path.join(os.tmpdir(), 'onething-next-texts-'))
}

async function writeText(root: string, text: string): Promise<void> {
  const dir = path.join(root, 'extensions', 'greeter')
  await fs.mkdir(dir, { recursive: true })
  await fs.writeFile(path.join(dir, 'greeter-rules.md'), text)
}

async function waitFor(condition: () => boolean): Promise<void> {
  while (!condition()) await new Promise((resolve) => setTimeout(resolve, 5))
}

describe('扩展的文字文件', () => {
  it('清单 texts 里的文件激活前读进来,末尾空白不算;文件改了环境重算,下一轮请求的系统提示就是新字,不用重启', async () => {
    const textsRoot = await tempDir()
    await writeText(textsRoot, '第一版\n\n')
    const world = await buildWorld({ extensions: [greeter], textsRoot })
    worlds.push(world)
    const session = await world.sessions.create({})
    const greeterText = (): string | undefined => session.environment().promptSystem.find((segment) => segment.id === 'greeter')?.text
    expect(greeterText()).toBe('第一版')
    await session.send({ text: '一' })
    await session.idle()
    expect(world.fake.requests[0].system).toContain('第一版')
    while (greeterText() !== '第二版') {
      await writeText(textsRoot, '第二版\n')
      await new Promise((resolve) => setTimeout(resolve, 20))
    }
    await session.send({ text: '二' })
    await session.idle()
    expect(world.fake.requests[1].system).toContain('第二版')
    expect(world.fake.requests[1].system).not.toContain('第一版')
  }, 30_000)

  it('清单里写了、磁盘上没有:装配失败,报错写明扩展与文件', async () => {
    const textsRoot = await tempDir()
    await expect(buildWorld({ extensions: [greeter], textsRoot })).rejects.toThrow(/greeter[\s\S]*greeter-rules\.md/)
  })

  it('占位符按名字填;文件里要的值没给、给了文件里没有的值,都报错并写明是哪个', () => {
    expect(fillText('t.md', '译成 {{target}},不超过 {{max}} 字', { target: '英文', max: 30 })).toBe('译成 英文,不超过 30 字')
    expect(() => fillText('t.md', '译成 {{target}}', {})).toThrow('t.md 里有 {{target}}')
    expect(() => fillText('t.md', '译成英文', { target: '英文' })).toThrow('t.md 里没有 {{target}}')
  })

  it('分节文字:「# 名字」起一节,节首尾的空行不算,## 往下是节里的正文;代码块里的 # 不算标题;第一个标题前有正文、同名两节都报错', () => {
    expect([...textSections('t.md', '\n# a\n\n第一节\n\n# b\n## 小标题\n```sh\n# 注释\n```\n')]).toEqual([['a', '第一节'], ['b', '## 小标题\n```sh\n# 注释\n```']])
    expect([...textSections('t.md', '# 空的\n\n')]).toEqual([['空的', '']])
    expect(() => textSections('t.md', '前言\n# a\n')).toThrow('t.md 在第一个「# 名字」标题之前有正文:前言')
    expect(() => textSections('t.md', '# a\n一\n# a\n二')).toThrow('t.md 里「# a」出现了两次')
  })

  it('section 按名字取一节、填值:节里要的值没给报错,给了没用上的值不报;没有这一节报错;文件改了下一次取的就是新的分节', async () => {
    const dir = await tempDir()
    await fs.writeFile(path.join(dir, 's.md'), '# hello\n你好 {{name}}\n\n# bye\n再见\n')
    let changed = 0
    const texts = await loadTexts({ dir, names: ['s.md'], files: nodeFileAccess, log: noopLogger, onChanged: () => { changed += 1 } })
    try {
      expect(texts.sectionKeys('s.md')).toEqual(['hello', 'bye'])
      expect(texts.section('s.md', 'hello', { name: '小明', unused: 1 })).toBe('你好 小明')
      expect(() => texts.section('s.md', 'hello')).toThrow('s.md 的「# hello」 里有 {{name}},调用方没给这个值')
      expect(() => texts.section('s.md', 'nope')).toThrow('文字文件 s.md 里没有「# nope」这一节')
      await fs.writeFile(path.join(dir, 's.md'), '# bye\n回头见\n')
      await waitFor(() => changed > 0)
      expect(texts.sectionKeys('s.md')).toEqual(['bye'])
      expect(texts.section('s.md', 'bye')).toBe('回头见')
    } finally {
      texts.dispose()
    }
  }, 30_000)

  it('扩展登记的工具把文字写在清单里的 md:说明、参数说明进工具定义,用法进系统提示,跑的时候读 result 那一节;改了 md 下一次请求就是新说明', async () => {
    const textsRoot = await tempDir()
    await writeEchoerText(textsRoot, '回显一段字')
    const world = await buildWorld({ extensions: [echoer], textsRoot })
    worlds.push(world)
    const session = await world.sessions.create({})
    world.fake.script([{ toolCalls: [{ id: 'c1', name: 'echo_words', args: { text: '嗨' } }] }, { parts: [{ kind: 'text', text: '好' }] }])
    await session.send({ text: '回显' })
    await session.idle()
    const [first, second] = world.fake.requests
    expect(first.tools.find((tool) => tool.name === 'echo_words')).toMatchObject({ description: '回显一段字', inputSchema: { type: 'object', properties: { text: { type: 'string', description: '要回显的字' } }, required: ['text'] } })
    expect(first.system).toContain('[echo_words]\n一次最多回显 3 个字。')
    expect(JSON.stringify(second.messages)).toContain('回显:嗨')
    await writeEchoerText(textsRoot, '回显一段字,原样')
    while (session.requestPreview().tools.find((tool) => tool.name === 'echo_words')?.description !== '回显一段字,原样') await new Promise((resolve) => setTimeout(resolve, 20))
    world.fake.script([{ parts: [{ kind: 'text', text: '好' }] }])
    await session.send({ text: '再来' })
    await session.idle()
    expect(world.fake.requests[2].tools.find((tool) => tool.name === 'echo_words')?.description).toBe('回显一段字,原样')
  }, 30_000)

  it('根目录:环境变量优先;其次是模块旁边打包拷来的那份;都没有就是模块所在目录的上一级(源码里的包根)', async () => {
    const bundleDir = await tempDir()
    const moduleUrl = pathToFileURL(path.join(bundleDir, 'backend-next.cjs')).href
    expect(defaultTextsRoot(moduleUrl, { [TEXTS_DIR_ENV]: '/repo/packages/backend-next' })).toBe('/repo/packages/backend-next')
    expect(defaultTextsRoot(moduleUrl, {})).toBe(path.dirname(bundleDir))
    await fs.mkdir(path.join(bundleDir, BUNDLED_TEXTS_DIR))
    expect(defaultTextsRoot(moduleUrl, {})).toBe(path.join(bundleDir, BUNDLED_TEXTS_DIR))
  })

  it('开发泳道起 Electron 时把环境变量指回这个包的源码目录,改仓库里的 md 不用重新打包', async () => {
    const devApp = await fs.readFile(new URL('../../../../apps/desktop-react/scripts/dev-app.mjs', import.meta.url), 'utf8')
    expect(devApp).toContain(`${TEXTS_DIR_ENV}: path.resolve(appRoot, '../../packages/backend-next')`)
    expect(path.resolve(new URL('../../../../apps/desktop-react', import.meta.url).pathname, '../../packages/backend-next')).toBe(path.resolve(new URL('../..', import.meta.url).pathname))
  })
})
