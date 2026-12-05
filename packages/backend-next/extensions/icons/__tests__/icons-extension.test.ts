import { afterEach, describe, expect, it } from 'vitest'
import { Client, Transport, type ContractClient } from '@onething/client-next/client-next'
import { ContractError } from '@onething/contract/contract-define'
import { iconsContract, type IconPack } from '@onething/contract/icons'
import { buildWorld, type World } from '../../../session/__tests__/session-world.js'
import { iconsExtension } from '../icons-extension.js'
import type { IconPackHost } from '../icons-pack.js'

const WORLDS: World[] = []

afterEach(async () => {
  for (const world of WORLDS.splice(0).reverse()) await world.dispose()
})

const svg = (body: string): string => `data:image/svg+xml;base64,${Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16">${body}</svg>`).toString('base64')}`

const DEMO: Parameters<IconPackHost['register']>[0] = {
  id: 'demo',
  name: '演示图标包',
  slots: {
    folder: { kind: 'mask', src: svg('<path d="M2 3h5l1 2h6v8H2z" fill="black"/>') },
  },
}

interface Opened {
  readonly world: World
  readonly icons: ContractClient<typeof iconsContract>
  readonly host: IconPackHost
}

async function open(): Promise<Opened> {
  const world = await buildWorld({ extensions: [iconsExtension], http: true })
  WORLDS.push(world)
  const icons = new Client(new Transport({ baseUrl: world.address!.baseUrl, token: world.address!.token })).of(iconsContract)
  const host = world.host.exportsOf('icons') as unknown as IconPackHost
  return { world, icons, host }
}

async function rejectionCode(attempt: Promise<unknown>): Promise<string | null> {
  try {
    await attempt
    return null
  } catch (error) {
    return error instanceof ContractError ? error.code : String(error)
  }
}

function slot(pack: IconPack, name: string) {
  return pack.slots[name]
}

describe('图标包登记表', () => {
  it('缺省是 builtin,列表第一行也是它;它的槽位是空的(默认脸在壳里)', async () => {
    const { icons } = await open()
    const active = await icons.queries.active({})
    expect(active).toMatchObject({ requested: 'builtin', missing: false, active: { id: 'builtin', slots: {} } })
    expect((await icons.queries.list({})).packs[0]).toMatchObject({ id: 'builtin', name: 'Onething', slotCount: 0 })
  })

  it('登记一个包之后能选中,active 带槽位与内容摘要;list 按登记顺序跟在 builtin 后面', async () => {
    const { icons, host } = await open()
    host.register(DEMO)

    const listed = await icons.queries.list({})
    expect(listed.packs.map((row) => row.id)).toEqual(['builtin', 'demo'])
    expect(listed.packs[1]).toMatchObject({ name: '演示图标包', slotCount: 1 })
    expect(listed.packs[1]!.revision).toMatch(/^[0-9a-f]{16}$/)

    const selected = await icons.commands.select({ id: 'demo' })
    expect(selected).toMatchObject({ requested: 'demo', missing: false, active: { id: 'demo' } })
    expect(slot(selected.active, 'folder')).toEqual(DEMO.slots.folder)
  })

  it('同一 id 登记两次当场拒;非法地址也拒', async () => {
    const { host } = await open()
    host.register(DEMO)
    expect(() => host.register(DEMO)).toThrow(/已存在/)
    expect(() => host.register({ ...DEMO, id: 'bad', slots: { folder: { kind: 'mask', src: 'https://e.test/a.svg' } } })).toThrow(/不合法/)
    expect(() => host.register({ ...DEMO, id: 'bad-mask', slots: { folder: { kind: 'mask', src: 'data:image/png;base64,AAAA' } } })).toThrow(/mask 只收 SVG/)
  })

  it('选不存在的包答 ICON_PACK_NOT_FOUND,设置不动', async () => {
    const { icons } = await open()
    expect(await rejectionCode(icons.commands.select({ id: 'ghost' }))).toBe('ICON_PACK_NOT_FOUND')
    expect((await icons.queries.active({})).requested).toBe('builtin')
  })

  it('选中的包被撤掉之后退回 builtin 并报 missing;requested 仍记着原 id', async () => {
    const { icons, host } = await open()
    const off = host.register(DEMO)
    await icons.commands.select({ id: 'demo' })
    off()
    expect(await icons.queries.active({})).toMatchObject({ requested: 'demo', missing: true, active: { id: 'builtin' } })
  })

  it('设置文件被人手改也生效,并发 icons.changed', async () => {
    const { world, icons, host } = await open()
    host.register(DEMO)
    const seen: unknown[] = []
    world.signals.on('icons.changed', (payload) => seen.push(payload))
    await icons.commands.select({ id: 'demo' })
    expect(seen.at(-1)).toMatchObject({ requested: 'demo', active: { id: 'demo' } })
    await world.settings.patch('icons', { pack: 'builtin' })
    expect((await icons.queries.active({})).active.id).toBe('builtin')
    expect(seen.at(-1)).toMatchObject({ requested: 'builtin', active: { id: 'builtin' } })
  })
})
