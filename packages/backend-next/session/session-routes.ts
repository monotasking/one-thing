import { zValidator } from '@hono/zod-validator'
import { Hono } from 'hono'
import { ContractError, type QueryInput } from '@onething/contract/contract-define'
import { sessionContract, type SessionCard, type SessionContract } from '@onething/contract/session'
import { clampPageLimit, type Page } from '@onething/contract/shapes'
import { invalidInput } from '@onething/backend-next/http-server'
import { RunRejectedError, type Session } from './session-commands.js'
import { cardOf } from './session-index.js'
import type { Sessions } from './session-sessions.js'

const { commands, queries } = sessionContract

export function sessionRoutes(sessions: Sessions): Hono {
  const open = async (sessionId: string): Promise<Session> => {
    if (!sessions.exists(sessionId)) throw new ContractError('SESSION_NOT_FOUND', `没有这个会话:${sessionId}`)
    return sessions.open(sessionId)
  }
  const starting = async <T>(start: () => Promise<T>): Promise<T> => {
    try {
      return await start()
    } catch (err) {
      if (err instanceof RunRejectedError) throw new ContractError('RUN_REJECTED', err.message, { runId: err.runId, by: err.by, reason: err.reason })
      throw err
    }
  }
  const app = new Hono()
  app.post('/api/session/create', zValidator('json', commands.create.input, invalidInput), async (c) => c.json({ id: (await sessions.create(c.req.valid('json'))).id }))
  app.post('/api/session/branch', zValidator('json', commands.branch.input, invalidInput), async (c) => {
    const input = c.req.valid('json')
    const session = await open(input.sessionId)
    return c.json(await session.branch({ fromMessageId: input.fromMessageId, ...(input.title === undefined ? {} : { title: input.title }) }))
  })
  app.post('/api/session/send', zValidator('json', commands.send.input, invalidInput), async (c) => {
    const input = c.req.valid('json')
    const session = await open(input.sessionId)
    return c.json(await starting(() => session.send({
      text: input.text,
      ...(input.attachments === undefined ? {} : { attachments: input.attachments }),
      ...(input.messageId === undefined ? {} : { messageId: input.messageId }),
      ...(input.branchId === undefined ? {} : { branchId: input.branchId }),
    })))
  })
  app.post('/api/session/retry', zValidator('json', commands.retry.input, invalidInput), async (c) => {
    const input = c.req.valid('json')
    const session = await open(input.sessionId)
    return c.json(await starting(() => session.retry(input.messageId)))
  })
  app.post('/api/session/abort', zValidator('json', commands.abort.input, invalidInput), async (c) => {
    const input = c.req.valid('json')
    return c.json({ aborted: (await open(input.sessionId)).abort('user', input.branchId) })
  })
  app.post('/api/session/respondPermission', zValidator('json', commands.respondPermission.input, invalidInput), async (c) => {
    const input = c.req.valid('json')
    const answered = (await open(input.sessionId)).respondPermission(input.requestId, input.decision)
    if (!answered) throw new ContractError('NO_PENDING_PERMISSION', `没有这张待答的卡:${input.requestId}`)
    return c.json({ answered })
  })
  app.post('/api/session/setYolo', zValidator('json', commands.setYolo.input, invalidInput), async (c) => {
    const input = c.req.valid('json')
    return c.json(await (await open(input.sessionId)).setYolo(input.yolo))
  })
  app.post('/api/session/loadTools', zValidator('json', commands.loadTools.input, invalidInput), async (c) => {
    const input = c.req.valid('json')
    return c.json(await (await open(input.sessionId)).loadTools(input.names))
  })
  app.post('/api/session/rename', zValidator('json', commands.rename.input, invalidInput), async (c) => {
    const input = c.req.valid('json')
    return c.json(await (await open(input.sessionId)).rename(input.title, 'user'))
  })
  app.post('/api/session/archive', zValidator('json', commands.archive.input, invalidInput), async (c) => {
    const input = c.req.valid('json')
    return c.json(await (await open(input.sessionId)).archive(input.archived))
  })
  app.post('/api/session/pin', zValidator('json', commands.pin.input, invalidInput), async (c) => {
    const input = c.req.valid('json')
    return c.json(await (await open(input.sessionId)).pin(input.pinned))
  })
  app.post('/api/session/delete', zValidator('json', commands.delete.input, invalidInput), async (c) => c.json(await sessions.delete(c.req.valid('json').sessionId)))
  app.post('/api/session/setWorkdir', zValidator('json', commands.setWorkdir.input, invalidInput), async (c) => {
    const input = c.req.valid('json')
    return c.json(await sessions.setWorkdir(input.sessionId, input.workdir))
  })
  app.post('/api/session/setModel', zValidator('json', commands.setModel.input, invalidInput), async (c) => {
    const input = c.req.valid('json')
    return c.json(await (await open(input.sessionId)).setModel(input.providerId, input.modelId))
  })
  app.post('/api/session/list', zValidator('json', queries.list.input, invalidInput), (c) => c.json(listPage(sessions, c.req.valid('json'))))
  app.post('/api/session/get', zValidator('json', queries.get.input, invalidInput), async (c) => c.json((await open(c.req.valid('json').sessionId)).fold()))
  app.post('/api/session/ledger', zValidator('json', queries.ledger.input, invalidInput), async (c) => {
    const input = c.req.valid('json')
    return c.json({ records: await (await open(input.sessionId)).records({ after: input.after ?? 0 }) })
  })
  app.post('/api/session/environment', zValidator('json', queries.environment.input, invalidInput), async (c) => c.json((await open(c.req.valid('json').sessionId)).environment()))
  app.post('/api/session/pendingPermissions', zValidator('json', queries.pendingPermissions.input, invalidInput), async (c) => c.json((await open(c.req.valid('json').sessionId)).pendingPermissions().map((p) => ({ ...p, effects: [...p.effects] }))))
  app.post('/api/session/inFlight', zValidator('json', queries.inFlight.input, invalidInput), async (c) => {
    const input = c.req.valid('json')
    const inFlight = (await open(input.sessionId)).inFlight(input.branchId)
    return c.json(inFlight === null ? null : { runId: inFlight.runId, parts: inFlight.parts.map((p) => ({ ...p })) })
  })
  app.post('/api/session/toolOutput', zValidator('json', queries.toolOutput.input, invalidInput), async (c) => {
    const input = c.req.valid('json')
    const text = await (await open(input.sessionId)).toolOutput(input.callId)
    return c.json(text === null ? { cleared: true as const } : { text })
  })
  app.post('/api/session/budget', zValidator('json', queries.budget.input, invalidInput), async (c) => c.json(await (await open(c.req.valid('json').sessionId)).budget()))
  return app
}

function listPage(sessions: Sessions, input: QueryInput<SessionContract, 'list'>): Page<SessionCard> {
  const limit = clampPageLimit(input.limit)
  const archived = input.archived ?? false
  const listed = sessions.list({ parent: input.parent, channel: input.channel, spaceId: input.spaceId }).filter((row) => !row.meta.deleted && row.meta.archived === archived)
  const rows = input.parent === undefined ? [...listed.filter((row) => row.meta.pinned), ...listed.filter((row) => !row.meta.pinned)] : listed
  const start = input.cursor === undefined ? 0 : Math.max(0, rows.findIndex((row) => row.meta.id === input.cursor) + 1)
  const slice = rows.slice(start, start + limit)
  return { items: slice.map(cardOf), nextCursor: start + limit < rows.length ? slice[slice.length - 1].meta.id : null }
}
