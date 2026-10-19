import { z } from 'zod'
import type { ExtensionApi } from '@onething/backend-next/extension'

const ACCOUNT_FILE = 'account.json'
const CURSOR_FILE = 'cursor.json'
const CONTACTS_FILE = 'contacts.json'
const HANDLED_FILE = 'handled.json'
const RELAYED_FILE = 'relayed.json'

const accountSchema = z.object({ id: z.string(), name: z.string() })
const cursorSchema = z.object({ getUpdatesBuf: z.string() })
const contactsSchema = z.record(z.string(), z.object({ contextToken: z.string(), name: z.string().optional() }))
const handledSchema = z.object({ throughSeq: z.number().int().nonnegative() })
const relayedSchema = z.record(z.string(), z.number().int().nonnegative())

export type WechatAccount = z.infer<typeof accountSchema>

export interface WechatContact {
  readonly contextToken: string
  readonly name?: string
}

export class WechatState {
  private writing: Promise<void> = Promise.resolve()

  private constructor(
    private readonly api: ExtensionApi,
    private accountNow: WechatAccount | null,
    private cursorNow: string,
    private contactsNow: Readonly<Record<string, WechatContact>>,
    private throughSeqNow: number | null,
    private relayedNow: Readonly<Record<string, number>>,
  ) {}

  static async open(api: ExtensionApi): Promise<WechatState> {
    const read = async <T>(name: string, schema: z.ZodType<T>): Promise<T | null> => {
      const parsed = schema.safeParse(await api.storage.readJson('truth', name).catch(() => null))
      return parsed.success ? parsed.data : null
    }
    return new WechatState(
      api,
      await read(ACCOUNT_FILE, accountSchema),
      (await read(CURSOR_FILE, cursorSchema))?.getUpdatesBuf ?? '',
      (await read(CONTACTS_FILE, contactsSchema)) ?? {},
      (await read(HANDLED_FILE, handledSchema))?.throughSeq ?? null,
      (await read(RELAYED_FILE, relayedSchema)) ?? {},
    )
  }

  account(): WechatAccount | null {
    return this.accountNow
  }

  cursor(): string {
    return this.cursorNow
  }

  contact(peerId: string): WechatContact | null {
    return this.contactsNow[peerId] ?? null
  }

  throughSeq(): number | null {
    return this.throughSeqNow
  }

  relayedThrough(sessionId: string): number | null {
    return this.relayedNow[sessionId] ?? null
  }

  setAccount(account: WechatAccount): Promise<void> {
    const changed = this.accountNow?.id !== account.id
    this.accountNow = account
    if (changed) {
      this.cursorNow = ''
      this.contactsNow = {}
    }
    return this.persist(async () => {
      await this.api.storage.writeJson('truth', ACCOUNT_FILE, account)
      if (!changed) return
      await this.api.storage.remove('truth', CURSOR_FILE)
      await this.api.storage.remove('truth', CONTACTS_FILE)
    })
  }

  clearLogin(): Promise<void> {
    this.accountNow = null
    this.cursorNow = ''
    this.contactsNow = {}
    return this.persist(async () => {
      for (const name of [ACCOUNT_FILE, CURSOR_FILE, CONTACTS_FILE]) await this.api.storage.remove('truth', name)
    })
  }

  setCursor(cursor: string): Promise<void> {
    this.cursorNow = cursor
    return this.persist(() => this.api.storage.writeJson('truth', CURSOR_FILE, { getUpdatesBuf: cursor }))
  }

  setContact(peerId: string, contact: WechatContact): Promise<void> {
    this.contactsNow = { ...this.contactsNow, [peerId]: contact }
    const snapshot = this.contactsNow
    return this.persist(() => this.api.storage.writeJson('truth', CONTACTS_FILE, snapshot))
  }

  setThroughSeq(seq: number): Promise<void> {
    this.throughSeqNow = seq
    return this.persist(() => this.api.storage.writeJson('truth', HANDLED_FILE, { throughSeq: seq }))
  }

  setRelayed(sessionId: string, seq: number): Promise<void> {
    this.relayedNow = { ...this.relayedNow, [sessionId]: seq }
    const snapshot = this.relayedNow
    return this.persist(() => this.api.storage.writeJson('truth', RELAYED_FILE, snapshot))
  }

  flushed(): Promise<void> {
    return this.writing
  }

  private persist(write: () => Promise<void>): Promise<void> {
    const run = this.writing.then(write)
    this.writing = run.catch((err: unknown) => { this.api.log.warn('wechat state write failed', { err }) })
    return run
  }
}
