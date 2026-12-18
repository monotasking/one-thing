import { ownWorkdir } from '@onething/contract/session-fold'
import path from 'node:path'
import { zValidator } from '@hono/zod-validator'
import { Hono } from 'hono'
import { ContractError } from '@onething/contract/contract-define'
import { gitContract } from '@onething/contract/git'
import { invalidInput, type ExtensionApi } from '@onething/backend-next/extension'
import { readDiff, readOriginal } from './git-diff.js'
import type { GitTool } from './git-run.js'
import type { GitStatuses } from './git-status.js'

const { queries } = gitContract

export function repoRelative(value: string): string {
  const normalized = path.posix.normalize(value)
  if (value.includes('\0') || path.posix.isAbsolute(normalized) || normalized === '.' || normalized === '..' || normalized.startsWith('../')) {
    throw new ContractError('INVALID_PATH', `路径要相对仓库根、用 /,不能是绝对路径、不能带 ..:${value}`, { path: value })
  }
  return normalized
}

export function gitRoutes(api: ExtensionApi, tool: GitTool, statuses: GitStatuses): Hono {
  const workdirOf = async (sessionId: string): Promise<string> => {
    const { meta } = await api.sessions.get(sessionId)
    const workdir = ownWorkdir(meta)
    if (workdir === null) throw new ContractError('NO_WORKDIR', `会话 ${sessionId} 是 ${meta.kind} 会话,没有工作目录`, { sessionId, kind: meta.kind })
    return workdir
  }
  const routes = new Hono()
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
  return routes
}
