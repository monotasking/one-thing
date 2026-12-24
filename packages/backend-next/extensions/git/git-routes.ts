import { ownWorkdir } from '@onething/contract/session-fold'
import path from 'node:path'
import { zValidator } from '@hono/zod-validator'
import { Hono } from 'hono'
import { ContractError } from '@onething/contract/contract-define'
import { gitContract, type GitRefs } from '@onething/contract/git'
import { invalidInput, type ExtensionApi } from '@onething/backend-next/extension'
import { createBranch, switchBranch } from './git-branch.js'
import { readChanges, readPatch } from './git-changes.js'
import { readCommit } from './git-commit.js'
import { readDiff, readOriginal, readOriginalBytes } from './git-diff.js'
import type { SensitiveCheck } from './git-lines.js'
import { readAuthors, readLog } from './git-log.js'
import { readRefs } from './git-refs.js'
import type { GitTool } from './git-run.js'
import type { GitStatuses } from './git-status.js'

const { commands, queries } = gitContract

export function repoRelative(value: string): string {
  const normalized = path.posix.normalize(value)
  if (value.includes('\0') || path.posix.isAbsolute(normalized) || normalized === '.' || normalized === '..' || normalized.startsWith('../')) {
    throw new ContractError('INVALID_PATH', `路径要相对仓库根、用 /,不能是绝对路径、不能带 ..:${value}`, { path: value })
  }
  return normalized
}

export function gitRoutes(api: ExtensionApi, tool: GitTool, statuses: GitStatuses, sensitive: () => Promise<SensitiveCheck>): Hono {
  const workdirOf = async (sessionId: string): Promise<string> => {
    const { meta } = await api.sessions.get(sessionId)
    const workdir = ownWorkdir(meta)
    if (workdir === null) throw new ContractError('NO_WORKDIR', `会话 ${sessionId} 是 ${meta.kind} 会话,没有工作目录`, { sessionId, kind: meta.kind })
    return workdir
  }
  const rootOf = async (sessionId: string): Promise<string> => (await tool.repoOf(await workdirOf(sessionId))).root
  const optionalPath = (value: string | undefined): string | null => (value === undefined ? null : repoRelative(value))
  const writing = async (sessionId: string, write: (root: string) => Promise<void>): Promise<GitRefs> => {
    const workdir = await workdirOf(sessionId)
    const { root } = await tool.repoOf(workdir)
    await write(root)
    await statuses.refresh(sessionId, workdir).catch((err: unknown) => { api.log.debug('git status refresh skipped', { sessionId, err }) })
    return readRefs(tool, root)
  }
  const routes = new Hono()
  routes.post('/api/git/switchBranch', zValidator('json', commands.switchBranch.input, invalidInput), async (c) => {
    const input = c.req.valid('json')
    return c.json(await writing(input.sessionId, (root) => switchBranch(tool, root, input.ref)))
  })
  routes.post('/api/git/createBranch', zValidator('json', commands.createBranch.input, invalidInput), async (c) => {
    const input = c.req.valid('json')
    return c.json(await writing(input.sessionId, (root) => createBranch(tool, root, { name: input.name, from: input.from, switch: input.switch !== false })))
  })
  routes.post('/api/git/refs', zValidator('json', queries.refs.input, invalidInput), async (c) => c.json(await readRefs(tool, await rootOf(c.req.valid('json').sessionId))))
  routes.post('/api/git/log', zValidator('json', queries.log.input, invalidInput), async (c) => {
    const { sessionId, skip, limit, path: file, ...filter } = c.req.valid('json')
    const scoped = file === undefined ? filter : { ...filter, path: repoRelative(file) }
    return c.json(await readLog(tool, await rootOf(sessionId), scoped, { skip, limit }))
  })
  routes.post('/api/git/authors', zValidator('json', queries.authors.input, invalidInput), async (c) => c.json({ authors: await readAuthors(tool, await rootOf(c.req.valid('json').sessionId)) }))
  routes.post('/api/git/commit', zValidator('json', queries.commit.input, invalidInput), async (c) => {
    const input = c.req.valid('json')
    return c.json(await readCommit(tool, await rootOf(input.sessionId), input.oid))
  })
  routes.post('/api/git/changes', zValidator('json', queries.changes.input, invalidInput), async (c) => {
    const input = c.req.valid('json')
    return c.json(await readChanges(tool, await rootOf(input.sessionId), { target: input.target, from: input.from ?? null }, await sensitive()))
  })
  routes.post('/api/git/patch', zValidator('json', queries.patch.input, invalidInput), async (c) => {
    const input = c.req.valid('json')
    const request = { base: input.base, target: input.target, path: repoRelative(input.path), from: optionalPath(input.from) }
    return c.json(await readPatch(tool, await rootOf(input.sessionId), request))
  })
  routes.post('/api/git/status', zValidator('json', queries.status.input, invalidInput), async (c) => {
    const input = c.req.valid('json')
    return c.json(await statuses.status(input.sessionId, await workdirOf(input.sessionId), input.refresh === true))
  })
  routes.post('/api/git/diff', zValidator('json', queries.diff.input, invalidInput), async (c) => {
    const input = c.req.valid('json')
    const request = { path: repoRelative(input.path), staged: input.staged === true, from: input.from === undefined ? null : repoRelative(input.from) }
    const repo = await tool.repoOf(await workdirOf(input.sessionId))
    return c.json(await readDiff(tool, repo.root, request))
  })
  routes.post('/api/git/original', zValidator('json', queries.original.input, invalidInput), async (c) => {
    const input = c.req.valid('json')
    const file = repoRelative(input.path)
    const repo = await tool.repoOf(await workdirOf(input.sessionId))
    return c.json(await readOriginal(tool, repo.root, file, input.version ?? 'head'))
  })
  routes.post('/api/git/originalBytes', zValidator('json', queries.originalBytes.input, invalidInput), async (c) => {
    const input = c.req.valid('json')
    const file = repoRelative(input.path)
    return c.json(await readOriginalBytes(tool, await rootOf(input.sessionId), file, input.version ?? 'head'))
  })
  return routes
}
