import type { ContractClient } from '@onething/client-next/client-next-client'
import { ContractError } from '@onething/contract/contract-define'
import { sessionContract, type SessionCard, type SessionContract } from '@onething/contract/session'
import { emptyFold, fold, ownModel, ownWorkdir } from '@onething/contract/session-fold'
import type { SealedSessionRecord } from '@onething/contract/session-records'
import { PAGE_MAX_LIMIT } from '@onething/contract/shapes'
import { normalizeWorkingDirectory } from '../../expose/projection'
import type { SessionSummary } from '../../expose/types'
import { getLogger } from '../../services/log'
import { messageOf } from '../kernel'
import type { SessionsBackend, SessionsPushTarget } from '../sessions-backend'
import { sidebarErrorText } from '../../expose/sidebar-errors'
import { t } from '../../i18n'
import type { CreateSessionOutcome, WorkdirOutcome } from '../sessions-source'
import { cardToSummary } from './card-summary'
import { newSessionModelOf, useNewSessionModels } from './model-defaults-next'
import { nextApi } from './next-connection'
import { nextStream, type NextStream } from './next-stream'
import { settleNewSessionPermission } from './permission-mode-next'
import { syncNextSpaces } from './spaces-next'

export interface NextSessionsDeps {
  readonly api: () => Promise<ContractClient<SessionContract>>
  readonly stream: () => NextStream
  readonly spaces?: () => Promise<void>
  readonly afterCreate?: (sessionId: string) => Promise<void>
}

const DEFAULT_DEPS: NextSessionsDeps = {
  api: () => nextApi(sessionContract),
  stream: nextStream,
  spaces: () => syncNextSpaces(),
  afterCreate: (sessionId) => settleNewSessionPermission(sessionId),
}

const log = getLogger('next.sessions')

const CARD_RECORDS = new Set([
  'session/created',
  'session/renamed',
  'session/pinned',
  'session/archived',
  'session/configured',
])

const ACTIVITY_RECORDS = new Set(['message/user'])

function cardOfCreated(sessionId: string, record: SealedSessionRecord): SessionCard {
  const meta = fold(emptyFold(sessionId), record).meta
  return {
    id: meta.id,
    kind: meta.kind,
    spaceId: meta.spaceId,
    title: meta.title,
    workdir: ownWorkdir(meta),
    parentSessionId: meta.parentSessionId ?? null,
    ordinal: meta.ordinal ?? null,
    channel: meta.channel ?? null,
    ...ownModel(meta),
    pinned: meta.pinned,
    archived: meta.archived,
    deleted: meta.deleted,
    createdAt: meta.createdAt,
    updatedAt: meta.updatedAt,
    lastSeq: record.seq,
  }
}

function patchSummaryWith(all: readonly SessionSummary[], sessionId: string, record: SealedSessionRecord): readonly SessionSummary[] {
  const index = all.findIndex((s) => s.id === sessionId)
  if (index < 0) return record.type === 'session/created' ? [...all, cardToSummary(cardOfCreated(sessionId, record))] : all
  const data = record.data as Record<string, unknown>
  const current = all[index]
  let next: SessionSummary = current
  if (record.type === 'session/renamed' && typeof data.title === 'string') next = { ...current, title: data.title, titlePending: undefined }
  else if (record.type === 'session/pinned' && typeof data.pinned === 'boolean') next = { ...current, isPinned: data.pinned }
  else if (record.type === 'session/configured') {
    const { settings } = fold(emptyFold(sessionId), record).meta
    const workdir = ownWorkdir({ settings })
    const { providerId, modelId } = ownModel({ settings })
    if (workdir !== null) next = { ...next, projectId: normalizeWorkingDirectory(workdir) }
    if (providerId !== null && modelId !== null) next = { ...next, model: modelId, provider: providerId }
  }
  if (next === current) return all
  const out = all.slice()
  out[index] = next
  return out
}

function withUserMessage(all: readonly SessionSummary[], sessionId: string, time: number): readonly SessionSummary[] {
  const current = all.find((s) => s.id === sessionId)
  if (current === undefined) return all
  const startsNaming = current.title.trim() === '' && !current.titlePending
  if (current.updatedAt >= time && !startsNaming) return all
  const next = { ...current, updatedAt: Math.max(current.updatedAt, time), ...(startsNaming ? { titlePending: true } : {}) }
  return all.map((s) => (s === current ? next : s))
}

export function judgeRecord(target: SessionsPushTarget, sessionId: string, record: SealedSessionRecord): void {
  if (!sessionId) return
  if (record.type === 'session/deleted') {
    target.removeSessions(new Set([sessionId]))
    return
  }
  const known = target.ledger().some((s) => s.id === sessionId)
  if (!known || CARD_RECORDS.has(record.type)) {
    target.patchLedger((all) => patchSummaryWith(all, sessionId, record))
    target.scheduleRefresh()
    return
  }
  if (ACTIVITY_RECORDS.has(record.type)) {
    target.patchLedger((all) => withUserMessage(all, sessionId, record.time))
  }
}

export class NextSessionsBackend implements SessionsBackend {
  readonly #deps: NextSessionsDeps

  constructor(deps: NextSessionsDeps = DEFAULT_DEPS) {
    this.#deps = deps
  }

  async fetchSessions(): Promise<SessionSummary[]> {
    const api = await this.#deps.api()
    const [page] = await Promise.all([api.queries.list({ limit: PAGE_MAX_LIMIT }), this.#syncSpaces()])
    return page.items.map(cardToSummary)
  }

  async #syncSpaces(): Promise<void> {
    try {
      await this.#deps.spaces?.()
    } catch (error) {
      log.warn('spaces.list failed; current space left as is', messageOf(error))
    }
  }

  async listen(target: SessionsPushTarget): Promise<() => void> {
    const stream = this.#deps.stream()
    const offRecord = stream.onRecord((sessionId, record) => judgeRecord(target, sessionId, record))
    const offReady = stream.onReady(({ first }) => {
      if (!first) target.scheduleRefresh()
    })
    await stream.ready()
    return () => {
      offRecord()
      offReady()
    }
  }

  async create(input: { spaceId: string; projectId: string | null; sessionKind?: 'project' }): Promise<CreateSessionOutcome> {
    const api = await this.#deps.api()
    const base = {
      spaceId: input.spaceId,
      ...(input.projectId ? { workdir: input.projectId } : {}),
      ...(input.sessionKind ? { kind: input.sessionKind } : {}),
    }
    const model = newSessionModelOf(input.spaceId)
    try {
      let sessionId: string
      try {
        sessionId = (await api.commands.create(model ? { ...base, settings: { model: { providerId: model.providerId, modelId: model.modelId } } } : base)).id
      } catch (error) {
        if (!model || !(error instanceof ContractError) || error.code !== 'MODEL_NOT_FOUND') throw error
        useNewSessionModels.getState().forget(input.spaceId)
        sessionId = (await api.commands.create(base)).id
      }
      await this.#deps.afterCreate?.(sessionId)
      return { ok: true, sessionId }
    } catch (error) {
      return { ok: false, error: messageOf(error), ...(error instanceof ContractError ? { code: error.code } : {}) }
    }
  }

  async setWorkdir(sessionId: string, workdir: string): Promise<WorkdirOutcome> {
    try {
      await (await this.#deps.api()).commands.configure({ sessionId, set: { workdir } })
      return { ok: true }
    } catch (error) {
      return { ok: false, error: sidebarErrorText({ code: error instanceof ContractError ? error.code : null, message: messageOf(error) }, t) }
    }
  }
}
