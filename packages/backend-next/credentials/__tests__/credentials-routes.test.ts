import { promises as fs } from 'node:fs'
import path from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { Client, Transport } from '@onething/client-next/client-next'
import { credentialsContract } from '@onething/contract/credentials'
import { spacesContract } from '@onething/contract/spaces'
import { buildWorld, type World } from '../../session/__tests__/session-world.js'

let world: World
afterEach(async () => {
  vi.restoreAllMocks()
  await world.dispose()
})

const client = (): Client => new Client(new Transport({ baseUrl: world.address!.baseUrl, token: world.address!.token }))
const credentialsApi = () => client().of(credentialsContract)
const spacesApi = () => client().of(spacesContract)
const spaceDir = (spaceId: string): string => path.join(world.root, 'store', 'spaces', spaceId)
const poolFileOf = (spaceId: string): string => path.join(spaceDir(spaceId), 'credentials.json')
const exists = (file: string): Promise<boolean> => fs.access(file).then(() => true, () => false)
const login = { account: { subject: 'user-1', email: 'u@example.test' }, registration: { client: 'c-1' }, token: { accessToken: 'at-plan', refreshToken: 'rt-plan', expiresAt: 9_999_999_999, scopes: [] } }

describe('契约 credentials 按空间', () => {
  it('add / list / status / setDisabled / remove / export / import 带 spaceId(不给是 default):各空间各一池、互不回落;secret 全局,任何空间都列、都删得到;不在清单 SPACE_NOT_FOUND、正在删 SPACE_DELETING', async () => {
    world = await buildWorld({ http: true })
    const api = credentialsApi()
    await spacesApi().commands.create({ id: 'work', name: '工作' })
    expect(await api.queries.status({ spaceId: 'work' })).toEqual({ keyring: 'none', state: 'absent' })
    const workKey = await api.commands.add({ providerId: 'acme', secret: 'sk-work-0001', spaceId: 'work' })
    const homeKey = await api.commands.add({ providerId: 'acme', secret: 'sk-home-0002' })
    expect(await api.queries.status({ spaceId: 'work' })).toEqual({ keyring: 'none', state: 'ready' })
    expect((await api.queries.list({ spaceId: 'work' })).map((card) => card.id)).toEqual([workKey.id])
    expect((await api.queries.list({})).map((card) => card.id)).toEqual([homeKey.id])
    expect((await world.credentials.forProvider('work', 'acme')).map((entry) => entry.kind === 'apiKey' && entry.secret)).toEqual(['sk-work-0001'])
    await expect(api.commands.setDisabled({ id: workKey.id, disabled: true })).rejects.toMatchObject({ code: 'CREDENTIAL_NOT_FOUND' })
    expect(await api.commands.setDisabled({ id: workKey.id, disabled: true, spaceId: 'work' })).toMatchObject({ disabled: true })

    const secret = await world.credentials.setSecret('ext:im', 'token', 'bot-secret')
    expect((await api.queries.list({ spaceId: 'work' })).map((card) => card.kind)).toEqual(['apiKey', 'secret'])
    expect(await api.commands.remove({ id: (secret as { id: string }).id, spaceId: 'work' })).toEqual({ ok: true })
    expect(await world.credentials.secret('ext:im', 'token')).toBeNull()

    const { bundle } = await api.commands.export({ passphrase: '口令', spaceId: 'work' })
    await spacesApi().commands.create({ id: 'other', name: '另一个' })
    expect(await api.commands.import({ bundle, passphrase: '口令', spaceId: 'other' })).toEqual({ imported: 1 })
    expect((await api.queries.list({ spaceId: 'other' })).map((card) => [card.id, card.kind === 'apiKey' && card.last4])).toEqual([[workKey.id, '0001']])
    expect(await api.commands.remove({ id: workKey.id, spaceId: 'other' })).toEqual({ ok: true })
    expect((await api.queries.list({ spaceId: 'work' })).map((card) => card.id)).toEqual([workKey.id])

    await expect(api.queries.list({ spaceId: 'ghost' })).rejects.toMatchObject({ code: 'SPACE_NOT_FOUND' })
    await expect(api.commands.add({ providerId: 'acme', secret: 'sk-x', spaceId: 'ghost' })).rejects.toMatchObject({ code: 'SPACE_NOT_FOUND' })
    let release = (): void => {}
    world.spaces.registerContent({ name: 'slow', remove: () => new Promise<void>((resolve) => { release = resolve }) })
    const deleting = spacesApi().commands.delete({ spaceId: 'work' })
    while (world.spaces.get('work')?.deleting !== true) await new Promise((resolve) => setTimeout(resolve, 1))
    await expect(api.queries.list({ spaceId: 'work' })).rejects.toMatchObject({ code: 'SPACE_DELETING' })
    await expect(api.commands.add({ providerId: 'acme', secret: 'sk-y', spaceId: 'work' })).rejects.toMatchObject({ code: 'SPACE_DELETING' })
    release()
    await deleting
  })

  it('建空间复制:钥匙原样拷过去(同 id),登录只拷账号、要重新登录,secret 不拷;之后改一边另一边不变;空白开始没有池子文件', async () => {
    world = await buildWorld({ http: true })
    const api = credentialsApi()
    await spacesApi().commands.create({ id: 'work', name: '工作' })
    const key = await api.commands.add({ providerId: 'acme', secret: 'sk-work-0001', spaceId: 'work' })
    const plan = await world.credentials.of('work').saveLogin('plan', login)
    await world.credentials.setSecret('ext:im', 'token', 'bot-secret')
    await spacesApi().commands.create({ id: 'copy', name: '抄工作', copyFrom: 'work' })
    await spacesApi().commands.create({ id: 'blank', name: '空白' })
    const copied = await world.credentials.of('copy').list()
    expect(copied).toEqual([key, { ...plan, expiresAt: null, needsLogin: true, inUse: false }])
    const copiedText = await fs.readFile(poolFileOf('copy'), 'utf8')
    expect(copiedText).not.toMatch(/bot-secret|at-plan|rt-plan/)
    expect(await exists(poolFileOf('blank'))).toBe(false)
    expect(await api.queries.list({ spaceId: 'blank' })).toEqual([expect.objectContaining({ kind: 'secret' })])
    await api.commands.remove({ id: key.id, spaceId: 'copy' })
    await api.commands.add({ providerId: 'acme', secret: 'sk-work-0002', spaceId: 'work' })
    expect((await world.credentials.forProvider('work', 'acme')).length).toBe(2)
    expect(await world.credentials.forProvider('copy', 'acme')).toEqual([])
    expect((await world.credentials.forProvider('work', 'plan'))[0]).toMatchObject({ kind: 'oauth', token: { accessToken: 'at-plan' } })
  })

  it('复制时来源的池子读不出来(锁着):SPACE_CREATE_FAILED,写到一半的东西随 spaces/<id>/ 删掉、清单里没有;同一个 id 再空白建是空的', async () => {
    world = await buildWorld({ http: true })
    await spacesApi().commands.create({ id: 'work', name: '工作' })
    await fs.mkdir(spaceDir('work'), { recursive: true })
    await fs.writeFile(poolFileOf('work'), 'not json')
    await expect(spacesApi().commands.create({ id: 'copy', name: '抄', copyFrom: 'work' })).rejects.toMatchObject({ code: 'SPACE_CREATE_FAILED', details: { content: 'credentials', step: 'copy', reason: expect.stringContaining('pool-unreadable') } })
    expect(await exists(spaceDir('copy'))).toBe(false)
    expect((await spacesApi().queries.list({})).map((space) => space.id)).toEqual(['default', 'work'])
    await spacesApi().commands.create({ id: 'copy', name: '空白' })
    expect(await credentialsApi().queries.status({ spaceId: 'copy' })).toEqual({ keyring: 'none', state: 'absent' })
  })

  it('删空间:按会话 → 凭证 → 设置的顺序关,池子文件随 spaces/<id>/ 删掉、不在盘上,这个空间的凭证答 SPACE_NOT_FOUND;别的空间与缺省空间的钥匙不受影响;关凭证那一步失败答 SPACE_DELETE_INCOMPLETE,再删一次接着删完', async () => {
    world = await buildWorld({ http: true })
    const api = credentialsApi()
    await spacesApi().commands.create({ id: 'work', name: '工作' })
    await spacesApi().commands.create({ id: 'keep', name: '留着' })
    await world.sessions.create({ spaceId: 'work' })
    await api.commands.add({ providerId: 'acme', secret: 'sk-work', spaceId: 'work' })
    await api.commands.add({ providerId: 'acme', secret: 'sk-keep', spaceId: 'keep' })
    await api.commands.add({ providerId: 'acme', secret: 'sk-home' })
    expect(await exists(poolFileOf('work'))).toBe(true)
    const order: string[] = []
    const closeSettings = world.settings.closeSpace.bind(world.settings)
    const closeCredentials = world.credentials.closeSpace.bind(world.credentials)
    const deleteSessions = world.sessions.deleteSpace.bind(world.sessions)
    vi.spyOn(world.sessions, 'deleteSpace').mockImplementation(async (spaceId) => { order.push('sessions'); await deleteSessions(spaceId) })
    vi.spyOn(world.settings, 'closeSpace').mockImplementation(async (spaceId) => { order.push('settings'); await closeSettings(spaceId) })
    vi.spyOn(world.credentials, 'closeSpace').mockRejectedValueOnce(new Error('盘满了')).mockImplementation(async (spaceId) => { order.push('credentials'); await closeCredentials(spaceId) })
    await expect(spacesApi().commands.delete({ spaceId: 'work' })).rejects.toMatchObject({ code: 'SPACE_DELETE_INCOMPLETE', details: { step: 'credentials', reason: '盘满了' } })
    expect(order).toEqual(['sessions'])
    expect(await exists(poolFileOf('work'))).toBe(true)
    expect(await spacesApi().commands.delete({ spaceId: 'work' })).toEqual({ deleted: true })
    expect(order).toEqual(['sessions', 'sessions', 'credentials', 'settings'])
    expect(await exists(spaceDir('work'))).toBe(false)
    await expect(api.queries.list({ spaceId: 'work' })).rejects.toMatchObject({ code: 'SPACE_NOT_FOUND' })
    expect(() => world.credentials.of('work')).toThrow(expect.objectContaining({ code: 'SPACE_NOT_FOUND' }))
    expect((await world.credentials.forProvider('keep', 'acme')).map((entry) => entry.kind === 'apiKey' && entry.secret)).toEqual(['sk-keep'])
    expect((await world.credentials.forProvider('default', 'acme')).map((entry) => entry.kind === 'apiKey' && entry.secret)).toEqual(['sk-home'])
  })

  it('reveal 只在那条钥匙所在的空间答原文', async () => {
    world = await buildWorld({ http: true })
    const api = credentialsApi()
    await spacesApi().commands.create({ id: 'work', name: '工作' })
    const key = await api.commands.add({ providerId: 'acme', secret: 'sk-work-0001', spaceId: 'work' })
    expect(await api.commands.reveal({ id: key.id, spaceId: 'work' })).toEqual({ secret: 'sk-work-0001' })
    await expect(api.commands.reveal({ id: key.id })).rejects.toMatchObject({ code: 'CREDENTIAL_NOT_FOUND' })
  })

  it('update / move 带 spaceId:改值只回末四位、改备注、挪先后;别的空间里没有这一条 CREDENTIAL_NOT_FOUND;密文 CREDENTIAL_IS_SECRET;oauth 换值 CREDENTIAL_NOT_API_KEY;index 不是非负整数 INVALID_INPUT;改完 list 的 inUse 跟着第一条走', async () => {
    world = await buildWorld({ http: true })
    const api = credentialsApi()
    await spacesApi().commands.create({ id: 'work', name: '工作' })
    const first = await api.commands.add({ providerId: 'acme', secret: 'sk-work-0001', label: '主', spaceId: 'work' })
    const second = await api.commands.add({ providerId: 'acme', secret: 'sk-work-0002', spaceId: 'work' })
    const replaced = await api.commands.update({ id: first.id, secret: 'sk-work-0009', spaceId: 'work' })
    expect(replaced).toMatchObject({ id: first.id, last4: '0009', label: '主', inUse: true })
    expect(JSON.stringify(replaced)).not.toContain('sk-work')
    expect(await api.commands.update({ id: second.id, label: '  备用  ', spaceId: 'work' })).toMatchObject({ label: '备用' })
    expect(await api.commands.update({ id: first.id, label: '', spaceId: 'work' })).toMatchObject({ label: null })
    await expect(api.commands.update({ id: first.id, label: 'x' })).rejects.toMatchObject({ code: 'CREDENTIAL_NOT_FOUND' })
    expect(await api.commands.move({ id: second.id, index: 0, spaceId: 'work' })).toMatchObject({ id: second.id, inUse: true })
    expect((await api.queries.list({ spaceId: 'work' })).map((card) => [card.id, card.kind !== 'secret' && card.inUse])).toEqual([[second.id, true], [first.id, false]])
    await expect(api.commands.move({ id: second.id, index: -1, spaceId: 'work' })).rejects.toMatchObject({ code: 'INVALID_INPUT' })
    await expect(api.commands.move({ id: second.id, index: 0.5, spaceId: 'work' })).rejects.toMatchObject({ code: 'INVALID_INPUT' })
    await expect(api.commands.update({ id: first.id, secret: '   ', spaceId: 'work' })).rejects.toMatchObject({ code: 'INVALID_INPUT' })
    const secret = await world.credentials.setSecret('ext:im', 'token', 'bot-secret')
    await expect(api.commands.update({ id: (secret as { id: string }).id, label: 'x', spaceId: 'work' })).rejects.toMatchObject({ code: 'CREDENTIAL_IS_SECRET' })
    const plan = await world.credentials.of('work').saveLogin('plan', login)
    await expect(api.commands.update({ id: plan.id, secret: 'sk-x', spaceId: 'work' })).rejects.toMatchObject({ code: 'CREDENTIAL_NOT_API_KEY' })
    await expect(api.commands.move({ id: first.id, index: 0, spaceId: 'ghost' })).rejects.toMatchObject({ code: 'SPACE_NOT_FOUND' })
    expect((await world.credentials.forProvider('work', 'acme')).map((entry) => entry.kind === 'apiKey' && entry.secret)).toEqual(['sk-work-0002', 'sk-work-0009'])
  })
})
