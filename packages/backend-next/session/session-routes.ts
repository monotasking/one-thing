import { zValidator } from '@hono/zod-validator'
import { Hono } from 'hono'
import { ContractError, type QueryInput } from '@onething/contract/contract-define'
import { sessionContract, type SessionCard, type SessionContract, type SessionStatus } from '@onething/contract/session'
import { ROOT_BRANCH_ID } from '@onething/contract/session-records'
import { pageOf } from '@onething/contract/session-turns'
import { PICK_TIERS, clampPageLimit, type Page, type PickMatch } from '@onething/contract/shapes'
import { invalidInput } from '@onething/backend-next/http-server'
import type { Picker } from '@onething/backend-next/pick'
import { RunRejectedError, type Session } from './session-commands.js'
import { cardOf, type SessionIndexRow } from './session-index.js'
import type { Sessions } from './session-sessions.js'

const { commands, queries } = sessionContract

export function sessionRoutes(sessions: Sessions, picker: Picker): Hono {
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
  app.post('/api/session/list', zValidator('json', queries.list.input, invalidInput), (c) => c.json(listPage(sessions, picker, c.req.valid('json'))))
  app.post('/api/session/get', zValidator('json', queries.get.input, invalidInput), async (c) => c.json((await open(c.req.valid('json').sessionId)).fold()))
  app.post('/api/session/page', zValidator('json', queries.page.input, invalidInput), async (c) => {
    const input = c.req.valid('json')
    const fold = (await open(input.sessionId)).fold()
    const branchId = input.branchId ?? ROOT_BRANCH_ID
    if (!Object.hasOwn(fold.branches, branchId)) throw new ContractError('BRANCH_NOT_FOUND', `会话 ${input.sessionId} 里没有分支 ${branchId}`)
    const page = pageOf(fold, branchId, { limit: clampPageLimit(input.limit), ...(input.before === undefined ? {} : { before: input.before }) })
    if (page === null) throw new ContractError('MESSAGE_NOT_FOUND', `会话 ${input.sessionId} 的分支 ${branchId} 的时间线上没有消息 ${input.before}`)
    return c.json(page)
  })
  app.post('/api/session/ledger', zValidator('json', queries.ledger.input, invalidInput), async (c) => {
    const input = c.req.valid('json')
    return c.json({ records: await (await open(input.sessionId)).records({ after: input.after ?? 0 }) })
  })
  app.post('/api/session/environment', zValidator('json', queries.environment.input, invalidInput), async (c) => c.json((await open(c.req.valid('json').sessionId)).environment()))
  app.post('/api/session/environmentSources', zValidator('json', queries.environmentSources.input, invalidInput), async (c) => c.json((await open(c.req.valid('json').sessionId)).environmentSources()))
  app.post('/api/session/requestPreview', zValidator('json', queries.requestPreview.input, invalidInput), async (c) => {
    const { sessionId, branchId } = c.req.valid('json')
    return c.json((await open(sessionId)).requestPreview(branchId))
  })
  app.post('/api/session/tools', zValidator('json', queries.tools.input, invalidInput), async (c) => c.json((await open(c.req.valid('json').sessionId)).tools()))
    /*
   * **一批会话的状态**(2026-10-27,会话列表每一行那一格用)。判据不在这里:每一条都问
   * 同一个 `SessionHandle.status()`,与扩展 api 的 `sessions.status` 同源 —— 批量只是为了
   * 让列表一次拿全,不出现 N+1。查不到的 id 安静跳过:列表里刚删掉的那条不该让整页失败。
   */
  app.post('/api/session/statuses', zValidator('json', queries.statuses.input, invalidInput), async (c) => {
    const { sessionIds } = c.req.valid('json')
    const out: Record<string, SessionStatus> = {}
    for (const sessionId of sessionIds) {
      if (!sessions.exists(sessionId)) continue
      out[sessionId] = (await sessions.open(sessionId)).status()
    }
    return c.json(out)
  })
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
  app.post('/api/session/blob', zValidator('json', queries.blob.input, invalidInput), async (c) => {
    const input = c.req.valid('json')
    return c.json(await (await open(input.sessionId)).blob(input.hash))
  })
  app.post('/api/session/budget', zValidator('json', queries.budget.input, invalidInput), async (c) => c.json(await (await open(c.req.valid('json').sessionId)).budget()))
  return app
}

interface ListedRow {
  readonly row: SessionIndexRow
  readonly match?: PickMatch
}

function listPage(sessions: Sessions, picker: Picker, input: QueryInput<SessionContract, 'list'>): Page<SessionCard> {
  const limit = clampPageLimit(input.limit)
  const archived = input.archived ?? false
  const listed = sessions.list({ parent: input.parent, channel: input.channel, spaceId: input.spaceId }).filter((row) => !row.meta.deleted && row.meta.archived === archived)
  const ordered = input.parent === undefined ? [...listed.filter((row) => row.meta.pinned), ...listed.filter((row) => !row.meta.pinned)] : listed
  const rows = input.query === undefined ? ordered.map((row): ListedRow => ({ row })) : pickedByTitle(picker, ordered, input.query)
  const start = input.cursor === undefined ? 0 : Math.max(0, rows.findIndex(({ row }) => row.meta.id === input.cursor) + 1)
  const slice = rows.slice(start, start + limit)
  return {
    items: slice.map(({ row, match }) => (match === undefined ? cardOf(row) : { ...cardOf(row), match })),
    nextCursor: start + limit < rows.length ? slice[slice.length - 1].row.meta.id : null,
  }
}

function pickedByTitle(picker: Picker, ordered: readonly SessionIndexRow[], query: string): ListedRow[] {
  if (query.trim() === '') return ordered.map((row) => ({ row }))
  const titled = ordered.filter((row): row is SessionIndexRow & { readonly meta: { readonly title: string } } => row.meta.title !== null)
  return picker.match(query, titled.map((row) => row.meta.title))
    .sort((a, b) => PICK_TIERS.indexOf(a.tier) - PICK_TIERS.indexOf(b.tier) || b.score - a.score || a.index - b.index)
    .map((hit) => ({ row: titled[hit.index], match: { tier: hit.tier, ranges: [...hit.ranges] } }))
}
