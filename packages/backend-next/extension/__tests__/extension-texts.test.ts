import { promises as fs } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { afterEach, describe, expect, it } from 'vitest'
import { buildWorld, type World } from '../../session/__tests__/session-world.js'
import { defineExtension } from '../extension-host.js'
import { BUNDLED_TEXTS_DIR, TEXTS_DIR_ENV, defaultTextsRoot, fillText } from '../extension-texts.js'

const greeter = defineExtension({
  manifest: { id: 'greeter', name: 'greeter', version: '0', description: 'greeter', texts: ['greeter-rules.md'] },
  activate(api) {
    api.stages.transform('environment', () => ({ promptSystem: [{ id: 'greeter', text: api.texts.get('greeter-rules.md'), order: 0 }] }))
  },
})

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
