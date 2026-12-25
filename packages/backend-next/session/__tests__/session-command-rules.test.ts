import { promises as fs } from 'node:fs'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { PERMISSION_SETTINGS_ID, type PermissionSettings } from '@onething/backend-next/permission'
import { buildWorld, type World } from './session-world.js'

type Session = Awaited<ReturnType<World['sessions']['create']>>

let world: World
beforeEach(async () => { world = await buildWorld() })
afterEach(async () => { await world.dispose() })

async function waitFor(condition: () => boolean): Promise<void> {
  for (let i = 0; i < 1000 && !condition(); i++) await new Promise((resolve) => setTimeout(resolve, 5))
  expect(condition()).toBe(true)
}

const runBash = (session: Session, command: string): Promise<unknown> => session.send({ text: `!tool bash ${JSON.stringify({ desc: '跑命令', command })}` })

const permissionTypes = async (session: Session): Promise<string[]> => (await session.records()).map((record) => record.type).filter((type) => type.startsWith('permission/'))

const bashOk = async (session: Session): Promise<boolean | undefined> => {
  const result = (await session.records()).filter((record) => record.type === 'toolCall/result').at(-1)
  return (result?.data as { ok?: boolean } | undefined)?.ok
}

const commandRules = (): PermissionSettings['commandRules'] => world.settings.get<PermissionSettings>(PERMISSION_SETTINGS_ID).commandRules

describe('bash 命令规则跟着工作目录走(permission.md §7.8)', () => {
  it('一个会话答「以后不问」:同一工作目录的另一个会话、这个工作目录上的项目开的线程都不再问;另一个工作目录照问', async () => {
    const first = await world.sessions.create({ workdir: world.workdir })
    await runBash(first, 'pwd -P')
    await waitFor(() => first.pendingPermissions().length === 1)
    const [card] = first.pendingPermissions()
    expect([card.title, card.alwaysLabel]).toEqual(['pwd -P', '`pwd` 这类以后不问(本项目)'])
    expect(first.respondPermission(card.requestId, 'always')).toBe(true)
    expect((await first.idle())?.outcome).toBe('completed')
    expect((await first.records()).find((record) => record.type === 'permission/answered')?.data).toEqual({ requestId: card.requestId, decision: 'allow', by: 'user', always: true })
    expect(commandRules()).toEqual({ [await fs.realpath(world.workdir)]: ['pwd'] })

    const sibling = await world.sessions.create({ workdir: world.workdir })
    await runBash(sibling, 'pwd -P')
    expect((await sibling.idle())?.outcome).toBe('completed')
    expect([await permissionTypes(sibling), await bashOk(sibling)]).toEqual([[], true])

    const project = await world.sessions.create({ kind: 'project', workdir: world.workdir })
    const thread = await world.sessions.create({ parentSessionId: project.id })
    expect(thread.task().settings.tools).toContain('bash')
    await runBash(thread, 'pwd -P')
    expect((await thread.idle())?.outcome).toBe('completed')
    expect([await permissionTypes(thread), await bashOk(thread)]).toEqual([[], true])

    const otherDir = path.join(world.root, 'other-project')
    await fs.mkdir(otherDir)
    const other = await world.sessions.create({ workdir: otherDir })
    await runBash(other, 'pwd -P')
    await waitFor(() => other.pendingPermissions().length === 1)
    expect(other.pendingPermissions()[0].alwaysLabel).toBe('`pwd` 这类以后不问(本项目)')
    other.respondPermission(other.pendingPermissions()[0].requestId, 'deny')
    expect((await other.idle())?.outcome).toBe('completed')
    expect(await bashOk(other)).toBe(false)
  })

  it('两个会话同时答「以后不问」(同一工作目录、不同的类):两类都记下,不互相覆盖', async () => {
    const one = await world.sessions.create({ workdir: world.workdir })
    const two = await world.sessions.create({ workdir: world.workdir })
    await runBash(one, 'true')
    await runBash(two, 'ls')
    await waitFor(() => one.pendingPermissions().length === 1 && two.pendingPermissions().length === 1)
    one.respondPermission(one.pendingPermissions()[0].requestId, 'always')
    two.respondPermission(two.pendingPermissions()[0].requestId, 'always')
    await Promise.all([one.idle(), two.idle()])
    expect([...commandRules()[await fs.realpath(world.workdir)]].sort()).toEqual(['ls', 'true'])
  })
})
