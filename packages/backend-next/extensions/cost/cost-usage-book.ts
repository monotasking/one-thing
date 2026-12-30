import { z } from 'zod'
import { costUsageTotalsSchema, type CostUsage, type CostUsageGrouping } from '@onething/contract/cost'
import type { SealedSessionRecord } from '@onething/contract/session-records'
import type { ExtensionApi } from '@onething/backend-next/extension'
import { COST_REPRICED_RECORD, COST_REQUEST_RECORD, type CostRepriced, type CostRequest } from './cost-request.js'
import { addRepriced, addRequest, daysTogether, localDayOf, usageOf, usageRangeOf, type CostUsageDays } from './cost-usage-days.js'

export const COST_USAGE_FILE = 'usage.json'
export const COST_WITHOUT_SESSION_FILE = 'without-session.json'

const COST_USAGE_VERSION = 2

const daysSchema = z.record(z.string(), z.record(z.string(), z.record(z.string(), costUsageTotalsSchema)))

const withoutSessionSchema = z.object({ version: z.literal(1), days: daysSchema })

const usageFileSchema = z.object({
  version: z.literal(COST_USAGE_VERSION),
  days: daysSchema,
  throughSessions: z.record(z.string(), z.number().int().nonnegative()),
})

export type CostUsageFile = z.infer<typeof usageFileSchema>

type CostUsageRebuildReason = 'missing' | 'unreadable' | 'version'

type UsageFileRead = { readonly kind: 'ok'; readonly file: CostUsageFile } | { readonly kind: 'rebuild'; readonly reason: CostUsageRebuildReason }

async function readUsageFile(api: ExtensionApi): Promise<UsageFileRead> {
  let raw: unknown
  try {
    raw = await api.storage.readJson<unknown>('derived', COST_USAGE_FILE)
  } catch (err) {
    if (err instanceof SyntaxError) return { kind: 'rebuild', reason: 'unreadable' }
    throw err
  }
  if (raw === null) return { kind: 'rebuild', reason: 'missing' }
  const parsed = usageFileSchema.safeParse(raw)
  if (parsed.success) return { kind: 'ok', file: parsed.data }
  const version = typeof raw === 'object' && 'version' in raw ? raw.version : undefined
  return { kind: 'rebuild', reason: version === COST_USAGE_VERSION ? 'unreadable' : 'version' }
}

export class CostUsageBook {
  private queue: Promise<void> = Promise.resolve()
  private closed = false
  private cursorsUnsaved = false
  private listedCaughtUp = false

  private constructor(private readonly api: ExtensionApi, private readonly days: CostUsageDays, private readonly throughSessions: Record<string, number>, private readonly withoutSession: CostUsageDays, private fileStale: boolean) {}

  static async open(api: ExtensionApi): Promise<CostUsageBook> {
    const [read, kept] = await Promise.all([readUsageFile(api), api.storage.readJson<unknown>('truth', COST_WITHOUT_SESSION_FILE)])
    const parsed = withoutSessionSchema.nullable().safeParse(kept)
    if (!parsed.success) api.log.warn('costs outside sessions are malformed, counting from zero', { file: COST_WITHOUT_SESSION_FILE })
    const withoutSession = parsed.data?.days ?? {}
    if (read.kind === 'ok') return new CostUsageBook(api, read.file.days, read.file.throughSessions, withoutSession, false)
    api.log.warn('cost usage rebuilding from every session ledger', { reason: read.reason, file: COST_USAGE_FILE })
    return new CostUsageBook(api, {}, {}, withoutSession, true)
  }

  observe(sessionId: string, record: SealedSessionRecord): Promise<void> {
    if (this.closed) return Promise.resolve()
    return this.enqueue(() => this.follow(sessionId, record))
  }

  addWithoutSession(spaceId: string, time: number, request: CostRequest): Promise<void> {
    return this.enqueue(async () => {
      addRequest(this.withoutSession, localDayOf(time), spaceId, request)
      await this.api.storage.writeJson('truth', COST_WITHOUT_SESSION_FILE, { version: 1, days: this.withoutSession })
    })
  }

  async usage(input: { readonly from?: string; readonly to?: string; readonly by: CostUsageGrouping; readonly spaceId?: string }): Promise<CostUsage> {
    if (!this.listedCaughtUp) {
      this.listedCaughtUp = true
      void this.enqueue(async () => {
        if ((await this.catchUpListedSessions()) || this.fileStale) await this.save()
      })
    }
    await this.queue
    return usageOf(daysTogether(this.days, this.withoutSession), usageRangeOf(input, localDayOf(this.api.clock.now())), input.by, input.spaceId)
  }

  countedSessions(): readonly string[] {
    return Object.keys(this.throughSessions)
  }

  async close(): Promise<void> {
    this.closed = true
    await this.queue
    if (this.cursorsUnsaved) await this.save()
  }

  private enqueue(work: () => Promise<void>): Promise<void> {
    this.queue = this.queue.then(work).catch((err: unknown) => { this.api.log.warn('cost usage fold failed', { err }) })
    return this.queue
  }

  private async catchUpListedSessions(): Promise<boolean> {
    let changed = false
    for (const card of await this.api.sessions.list()) {
      if (this.closed) break
      if (card.lastSeq <= (this.throughSessions[card.id] ?? 0)) continue
      if (await this.catchUp(card.id)) changed = true
    }
    return changed
  }

  private async follow(sessionId: string, record: SealedSessionRecord): Promise<void> {
    const cursor = this.throughSessions[sessionId] ?? 0
    if (record.seq <= cursor) return
    if (record.type !== COST_REQUEST_RECORD && record.type !== COST_REPRICED_RECORD && record.seq === cursor + 1) {
      this.throughSessions[sessionId] = record.seq
      this.cursorsUnsaved = true
      return
    }
    if (await this.catchUp(sessionId)) await this.save()
  }

  private async catchUp(sessionId: string): Promise<boolean> {
    const after = this.throughSessions[sessionId] ?? 0
    let records: readonly SealedSessionRecord[]
    try {
      records = await this.api.ledger.read(sessionId, { after })
    } catch (err) {
      this.api.log.warn('cost usage session unreadable, cursor kept', { sessionId, after, err })
      return false
    }
    const last = records.at(-1)
    if (last === undefined) return false
    const spaceId = this.api.sessions.spaceOf(sessionId)
    for (const record of records) {
      if (record.type === COST_REQUEST_RECORD) addRequest(this.days, localDayOf(record.time), spaceId, record.data as CostRequest)
      if (record.type === COST_REPRICED_RECORD) for (const line of (record.data as CostRepriced).lines) addRepriced(this.days, localDayOf(line.time), spaceId, line)
    }
    this.throughSessions[sessionId] = last.seq
    return true
  }

  private async save(): Promise<void> {
    const file: CostUsageFile = { version: COST_USAGE_VERSION, days: this.days, throughSessions: this.throughSessions }
    await this.api.storage.writeJson('derived', COST_USAGE_FILE, file)
    this.cursorsUnsaved = false
    this.fileStale = false
  }
}
