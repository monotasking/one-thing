import os from 'node:os'
import path from 'node:path'
import { zValidator } from '@hono/zod-validator'
import { Hono } from 'hono'
import { ContractError } from '@onething/contract/contract-define'
import type { FoldedUserMessage } from '@onething/contract/session-fold'
import { clampPageLimit } from '@onething/contract/shapes'
import { DEFAULT_SPACE_ID } from '@onething/contract/spaces'
import { workspaceContract } from '@onething/contract/workspace'
import { invalidInput, type ExtensionApi } from '@onething/backend-next/extension'
import type { WorkspaceCodingDirs } from './workspace-coding-dirs.js'
import { pickFiles, type SensitiveCheck, type WorkspaceFileLists } from './workspace-files.js'
import { readAttachment, readWorkspaceImage, readWorkspaceText } from './workspace-read.js'
import { listDir, readTreeFile, readTreeImage, renameInPlace, statPath } from './workspace-tree.js'
import type { WorkspaceDirWatches } from './workspace-tree-watch.js'

const { commands, queries } = workspaceContract

export interface WorkspaceRouteParts {
  readonly lists: WorkspaceFileLists
  readonly codingDirs: WorkspaceCodingDirs
  readonly watches: WorkspaceDirWatches
  readonly sensitive: () => Promise<SensitiveCheck>
}

export function workspaceRoutes(api: ExtensionApi, { lists, codingDirs, watches, sensitive }: WorkspaceRouteParts): Hono {
  const workdirOf = async (sessionId: string): Promise<string> => {
    const { meta } = await api.sessions.get(sessionId)
    if (meta.workdir === null) throw new ContractError('NO_WORKDIR', `会话 ${sessionId} 是 ${meta.kind} 会话,没有工作目录`, { sessionId, kind: meta.kind })
    return meta.workdir
  }
  const routes = new Hono()
  routes.post('/api/workspace/files', zValidator('json', queries.files.input, invalidInput), async (c) => {
    const input = c.req.valid('json')
    const listing = await lists.listing(await workdirOf(input.sessionId), input.refresh === true)
    const items = pickFiles(listing, input.query, clampPageLimit(input.limit), (query, texts, options) => api.pick.match(query, texts, options))
    return c.json({ items, files: listing.paths.length, truncated: listing.truncated, sensitiveWorkdir: listing.sensitiveWorkdir, scannedAt: listing.scannedAt })
  })
  routes.post('/api/workspace/read', zValidator('json', queries.read.input, invalidInput), async (c) => {
    const input = c.req.valid('json')
    return c.json(await readWorkspaceText(api.files, await workdirOf(input.sessionId), input.path))
  })
  routes.post('/api/workspace/image', zValidator('json', queries.image.input, invalidInput), async (c) => {
    const input = c.req.valid('json')
    return c.json(await readWorkspaceImage(api.files, await workdirOf(input.sessionId), input.path))
  })
  routes.post('/api/workspace/attachment', zValidator('json', queries.attachment.input, invalidInput), async (c) => {
    const input = c.req.valid('json')
    const message = (await api.sessions.get(input.sessionId)).messages.find((m): m is FoldedUserMessage => m.role === 'user' && m.id === input.messageId && !m.deleted)
    if (message === undefined) throw new ContractError('MESSAGE_NOT_FOUND', `会话 ${input.sessionId} 里没有用户消息 ${input.messageId}`, { messageId: input.messageId })
    const attachment = message.attachments[input.index]
    if (attachment === undefined) throw new ContractError('ATTACHMENT_NOT_FOUND', `消息 ${input.messageId} 只有 ${message.attachments.length} 个附件,没有第 ${input.index} 个(从 0 数)`, { messageId: input.messageId, index: input.index })
    return c.json(await readAttachment(api.files, attachment))
  })
  routes.post('/api/workspace/codingDirs', zValidator('json', queries.codingDirs.input, invalidInput), async (c) => c.json({ items: await codingDirs.list(c.req.valid('json').spaceId ?? DEFAULT_SPACE_ID) }))
  routes.post('/api/workspace/addCodingDir', zValidator('json', commands.addCodingDir.input, invalidInput), async (c) => {
    const input = c.req.valid('json')
    return c.json({ items: await codingDirs.add(input.spaceId ?? DEFAULT_SPACE_ID, input.path) })
  })
  routes.post('/api/workspace/removeCodingDir', zValidator('json', commands.removeCodingDir.input, invalidInput), async (c) => {
    const input = c.req.valid('json')
    return c.json({ items: await codingDirs.remove(input.spaceId ?? DEFAULT_SPACE_ID, input.path) })
  })
  routes.post('/api/workspace/listDir', zValidator('json', queries.listDir.input, invalidInput), async (c) => c.json(await listDir(api.files, c.req.valid('json').path, await sensitive())))
  routes.post('/api/workspace/readFile', zValidator('json', queries.readFile.input, invalidInput), async (c) => {
    const input = c.req.valid('json')
    return c.json(await readTreeFile(api.files, input.path, input.maxBytes))
  })
  routes.post('/api/workspace/readImage', zValidator('json', queries.readImage.input, invalidInput), async (c) => c.json(await readTreeImage(api.files, c.req.valid('json').path)))
  routes.post('/api/workspace/stat', zValidator('json', queries.stat.input, invalidInput), async (c) => c.json(await statPath(api.files, c.req.valid('json').path)))
  routes.post('/api/workspace/home', zValidator('json', queries.home.input, invalidInput), (c) => c.json({ path: os.homedir() }))
  routes.post('/api/workspace/rename', zValidator('json', commands.rename.input, invalidInput), async (c) => {
    const input = c.req.valid('json')
    const renamed = await renameInPlace(api.files, input.path, input.name, await sensitive())
    lists.invalidateOverlapping(path.dirname(renamed.path))
    return c.json(renamed)
  })
  routes.post('/api/workspace/watchDir', zValidator('json', commands.watchDir.input, invalidInput), async (c) => c.json(await watches.watch(c.req.valid('json').path)))
  routes.post('/api/workspace/unwatchDir', zValidator('json', commands.unwatchDir.input, invalidInput), async (c) => c.json(await watches.unwatch(c.req.valid('json').watchId)))
  return routes
}
