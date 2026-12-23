import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { Client, Transport } from '@onething/client-next/client-next'
import { gitContract, type GitStatus } from '@onething/contract/git'
import { buildWorld, type World } from '../../../session/__tests__/session-world.js'
import { createGitExtension, gitExtension } from '../git-extension.js'
import { ISOLATED_GIT_ENV, buildRig, type Rig } from './git-rig.js'

let world: World | null = null
let rig: Rig
beforeEach(async () => {
  for (const [name, value] of Object.entries(ISOLATED_GIT_ENV)) vi.stubEnv(name, value)
  rig = await buildRig()
})
afterEach(async () => {
  await world?.dispose()
  world = null
  await rig.dispose()
  vi.unstubAllEnvs()
})

const gitApi = () => new Client(new Transport({ baseUrl: world!.address!.baseUrl, token: world!.address!.token })).of(gitContract)

async function waitFor<T>(probe: () => T | Promise<T>, done: (value: T) => boolean): Promise<T> {
  for (let attempt = 0; attempt < 400; attempt++) {
    const value = await probe()
    if (done(value)) return value
    await new Promise((resolve) => setTimeout(resolve, 10))
  }
  throw new Error('等不到')
}

describe('git 契约', () => {
  it('status(带增删行数与合计)/ diff / original 走 HTTP;chat 会话答 NO_WORKDIR,不在仓库里答 NOT_A_REPO,没有的会话答 SESSION_NOT_FOUND', async () => {
    world = await buildWorld({ http: true, extensions: [gitExtension] })
    const root = await rig.repo({ 'src/a.ts': 'one\ntwo\n' })
    await rig.write(root, 'src/a.ts', 'one\nTWO\n')
    const session = await world.sessions.create({ workdir: path.join(root, 'src') })
    const status = await gitApi().queries.status({ sessionId: session.id })
    expect(status).toMatchObject({ root, workdir: 'src', entries: [{ path: 'src/a.ts', unstaged: 'modified', stagedLines: null, unstagedLines: { added: 1, deleted: 1, binary: false } }] })
    expect(status.lineTotals).toEqual({ staged: { files: 0, added: 0, deleted: 0, binaryFiles: 0, uncountedFiles: 0 }, unstaged: { files: 1, added: 1, deleted: 1, binaryFiles: 0, uncountedFiles: 0 } })
    expect((await gitApi().queries.diff({ sessionId: session.id, path: 'src/a.ts' })).hunks[0].lines.map((l) => `${l.kind}:${l.text}`)).toEqual(['context:one', 'delete:two', 'add:TWO'])
    expect(await gitApi().queries.original({ sessionId: session.id, path: 'src/a.ts' })).toMatchObject({ exists: true, text: 'one\ntwo\n', version: 'head' })
    const chat = await world.sessions.create({})
    await expect(gitApi().queries.status({ sessionId: chat.id })).rejects.toMatchObject({ code: 'NO_WORKDIR' })
    await expect(gitApi().queries.status({ sessionId: 'nope' })).rejects.toMatchObject({ code: 'SESSION_NOT_FOUND' })
    const outside = await world.sessions.create({ workdir: await rig.dir() })
    await expect(gitApi().queries.status({ sessionId: outside.id })).rejects.toMatchObject({ code: 'NOT_A_REPO' })
    await expect(gitApi().queries.diff({ sessionId: outside.id, path: 'x' })).rejects.toMatchObject({ code: 'NOT_A_REPO' })
  })

  it('路径必须相对仓库根:绝对路径、带 .. 的答 INVALID_PATH', async () => {
    world = await buildWorld({ http: true, extensions: [gitExtension] })
    const root = await rig.repo({ 'a.txt': 'a\n' })
    const session = await world.sessions.create({ workdir: root })
    for (const file of ['../a.txt', '/etc/passwd', 'x/../../a.txt', '.']) {
      await expect(gitApi().queries.diff({ sessionId: session.id, path: file })).rejects.toMatchObject({ code: 'INVALID_PATH' })
      await expect(gitApi().queries.original({ sessionId: session.id, path: file })).rejects.toMatchObject({ code: 'INVALID_PATH' })
    }
    await expect(gitApi().queries.diff({ sessionId: session.id, path: 'a.txt', staged: true, from: '../b' })).rejects.toMatchObject({ code: 'INVALID_PATH' })
  })

  it('找不到能用的 git:三条查询都答 GIT_UNAVAILABLE、说清为什么,不去跑 git', async () => {
    const calls: string[] = []
    const noGit = createGitExtension({ locate: async () => { calls.push('locate'); return { found: false, reason: '只有 macOS 自带的 /usr/bin/git 占位程序' } } })
    world = await buildWorld({ http: true, extensions: [noGit] })
    const root = await rig.repo({ 'a.txt': 'a\n' })
    const session = await world.sessions.create({ workdir: root })
    await expect(gitApi().queries.status({ sessionId: session.id })).rejects.toMatchObject({ code: 'GIT_UNAVAILABLE', message: expect.stringContaining('占位程序') })
    await expect(gitApi().queries.diff({ sessionId: session.id, path: 'a.txt' })).rejects.toMatchObject({ code: 'GIT_UNAVAILABLE' })
    await expect(gitApi().queries.original({ sessionId: session.id, path: 'a.txt' })).rejects.toMatchObject({ code: 'GIT_UNAVAILABLE' })
    expect(calls.length).toBeGreaterThanOrEqual(3)
  })

  it('一轮结束在后台刷一次 status,变了发 git.changed、查询答新的;没变不发;refresh 手动刷', async () => {
    world = await buildWorld({ http: true, extensions: [gitExtension] })
    const root = await rig.repo({ 'a.txt': 'a\n' })
    const session = await world.sessions.create({ workdir: root })
    const signals: unknown[] = []
    world.signals.on('git.changed', (payload) => { signals.push(payload) })
    const current = (): Promise<GitStatus> => gitApi().queries.status({ sessionId: session.id })
    expect((await current()).entries).toEqual([])
    expect(signals).toEqual([{ sessionId: session.id, root }])
    await rig.write(root, 'a.txt', 'changed\n')
    expect((await current()).entries).toEqual([])
    world.clock.advance(1000)
    await session.send({ text: '改一下' })
    await session.idle()
    await waitFor(() => signals.length, (count) => count === 2)
    expect((await current()).entries.map((e) => e.path)).toEqual(['a.txt'])
    world.clock.advance(1000)
    await session.send({ text: '再来一轮' })
    await session.idle()
    await waitFor(current, (status) => status.refreshedAt === world!.clock.now())
    expect(signals).toHaveLength(2)
    await rig.write(root, 'b.txt', 'new\n')
    expect((await gitApi().queries.status({ sessionId: session.id, refresh: true })).entries.map((e) => e.path)).toEqual(['a.txt', 'b.txt'])
    expect(signals).toHaveLength(3)
  })

  it('历史、分支、提交、改动走 HTTP;切换与新建答新的 refs 并发 git.changed;不是全名的引用挡在契约外', async () => {
    world = await buildWorld({ http: true, extensions: [gitExtension] })
    const root = await rig.repo({ 'src/a.ts': 'one\n' })
    rig.git(root, 'branch', 'side')
    const session = await world.sessions.create({ workdir: path.join(root, 'src') })
    const at = { sessionId: session.id }
    const signals: unknown[] = []
    world.signals.on('git.changed', (payload) => { signals.push(payload) })
    const { commits } = await gitApi().queries.log(at)
    expect(commits.map((row) => row.subject)).toEqual(['init'])
    expect(await gitApi().queries.authors(at)).toEqual({ authors: ['t'] })
    expect(await gitApi().queries.commit({ ...at, oid: commits[0].oid })).toMatchObject({ message: 'init', containedIn: expect.arrayContaining(['main', 'side']) })
    const changes = await gitApi().queries.changes({ ...at, target: commits[0].oid })
    expect(changes.files.map((file) => file.path)).toEqual(['src/a.ts'])
    expect((await gitApi().queries.patch({ ...at, base: changes.base, target: commits[0].oid, path: 'src/a.ts' })).hunks).toHaveLength(1)
    await gitApi().queries.status(at)
    expect(signals).toHaveLength(1)
    expect((await gitApi().commands.switchBranch({ ...at, ref: 'refs/heads/side' })).head.branch).toBe('refs/heads/side')
    expect(signals).toHaveLength(2)
    const made = await gitApi().commands.createBranch({ ...at, name: 'only-made', from: 'HEAD', switch: false })
    expect([made.head.branch, made.refs.some((ref) => ref.name === 'only-made')]).toEqual(['refs/heads/side', true])
    expect(signals).toHaveLength(3)
    await expect(gitApi().commands.switchBranch({ ...at, ref: '--orphan' })).rejects.toMatchObject({ code: 'INVALID_INPUT' })
    await expect(gitApi().queries.log({ ...at, ref: '--output=x' })).rejects.toMatchObject({ code: 'INVALID_INPUT' })
    await expect(gitApi().queries.log({ ...at, path: '../x' })).rejects.toMatchObject({ code: 'INVALID_PATH' })
  })
})
