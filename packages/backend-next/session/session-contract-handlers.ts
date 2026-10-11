import { ContractError, type CommandInput, type CommandOutput, type QueryInput, type QueryOutput } from '@onething/contract/contract-define'
import { sessionContract, type SessionCard, type SessionContract } from '@onething/contract/session'
import { clampPageLimit, type Page } from '@onething/contract/shapes'
import type { ContractHandler } from '@onething/backend-next/extension'
import { RunRejectedError } from './session-commands.js'
import type { Sessions } from './session-sessions.js'

type Commands = { [K in keyof SessionContract['commands']]: (input: CommandInput<SessionContract, K>) => Promise<CommandOutput<SessionContract, K>> }
type Queries = { [K in keyof SessionContract['queries']]: (input: QueryInput<SessionContract, K>) => Promise<QueryOutput<SessionContract, K>> }

export function sessionContractHandlers(sessions: Sessions): Readonly<Record<string, ContractHandler>> {
  const open = async (sessionId: string) => {
    if (!sessions.exists(sessionId)) throw new ContractError('SESSION_NOT_FOUND', `没有这个会话:${sessionId}`)
    return sessions.open(sessionId)
  }
  const commands: Commands = {
    create: async (input) => ({ id: (await sessions.create(input)).id }),
    send: async (input) => {
      const session = await open(input.sessionId)
      try {
        return await session.send({ text: input.text, ...(input.messageId === undefined ? {} : { messageId: input.messageId }) })
      } catch (err) {
        if (err instanceof RunRejectedError) throw new ContractError('RUN_REJECTED', err.message, { runId: err.runId, by: err.by, reason: err.reason })
        throw err
      }
    },
    abort: async (input) => ({ aborted: (await open(input.sessionId)).abort('user') }),
    respondPermission: async (input) => {
      const answered = (await open(input.sessionId)).respondPermission(input.requestId, input.decision)
      if (!answered) throw new ContractError('NO_PENDING_PERMISSION', `没有这张待答的卡:${input.requestId}`)
      return { answered }
    },
  }
  const queries: Queries = {
    list: async (input) => {
      const limit = clampPageLimit(input.limit)
      const rows = sessions.list().filter((row) => !row.meta.deleted)
      const start = input.cursor === undefined ? 0 : Math.max(0, rows.findIndex((row) => row.meta.id === input.cursor) + 1)
      const slice = rows.slice(start, start + limit)
      const items: SessionCard[] = slice.map((row) => ({
        id: row.meta.id, title: row.meta.title, workdir: row.meta.workdir, providerId: row.meta.providerId, modelId: row.meta.modelId,
        archived: row.meta.archived, deleted: row.meta.deleted, createdAt: row.meta.createdAt, updatedAt: row.meta.updatedAt, lastSeq: row.lastSeq,
      }))
      const page: Page<SessionCard> = { items, nextCursor: start + limit < rows.length ? slice[slice.length - 1].meta.id : null }
      return page
    },
    get: async (input) => (await open(input.sessionId)).fold(),
    ledger: async (input) => ({ records: await (await open(input.sessionId)).records({ after: input.after ?? 0 }) }),
    environment: async (input) => (await open(input.sessionId)).environment(),
    pendingPermissions: async (input) => (await open(input.sessionId)).pendingPermissions().map((p) => ({ ...p, effects: [...p.effects] })),
    inFlight: async (input) => {
      const inFlight = (await open(input.sessionId)).inFlight()
      return inFlight === null ? null : { runId: inFlight.runId, parts: inFlight.parts.map((p) => ({ ...p })) }
    },
  }
  return { ...commands, ...queries } as unknown as Readonly<Record<string, ContractHandler>>
}

export { sessionContract }
