import type { FoldedMeta, FoldedSession } from '@onething/contract/session-fold'
import { ROOT_BRANCH_ID } from '@onething/contract/session-records'
import type { TaskIdentity } from '@onething/contract/stages'
import type { ExtensionTexts } from '@onething/backend-next/extension'
import type { HandleGift, HandleNamer, HandleSource, HandleWrite, NamedHandle } from '@onething/backend-next/handle'
import type { NoticeAttachment } from '@onething/contract/session-records'
import { OUTPUT_HANDLE_KIND } from '@onething/backend-next/toolkit'
import { isTextFileName } from './session-attachments.js'
import { CONVERSATION_DEFAULT_LIMIT, conversationSource, SESSION_HANDLES_TEXT_FILE } from './session-handles.js'
import type { SessionIndexRow } from './session-index.js'
import { HOP_LIMIT } from './session-hops.js'
import type { HeldMessage, MessageSource, SendResult } from './session-delivery.js'

export const RELATIVE_KIND = 'session'
export const PARENT_NAME = '项目'

export interface RelativeSend {
  readonly text: string
  readonly attachments: readonly { readonly path: string }[]
  readonly source: MessageSource
}

export interface GiftArrival {
  readonly from: string
  readonly note: string | null
}

export interface ReceivedGift {
  readonly name: number
  readonly lines: number
  readonly bytes: number
  readonly text: string | null
}

export interface RelativesDeps {
  readonly rows: () => readonly SessionIndexRow[]
  readonly fold: (sessionId: string) => Promise<FoldedSession>
  readonly identity: (sessionId: string) => Promise<TaskIdentity>
  readonly namesOf: (identity: TaskIdentity) => readonly NamedHandle[]
  readonly send: (from: string, sessionId: string, input: RelativeSend) => Promise<SendResult | HeldMessage>
  readonly stop: (from: string, sessionId: string) => Promise<{ readonly running: boolean; readonly calls: number }>
  readonly receive: (sessionId: string, gift: HandleGift, arrival: GiftArrival) => Promise<ReceivedGift>
  readonly texts: ExtensionTexts
}

export function threadName(ordinal: number | undefined): string {
  return `T${ordinal ?? '?'}`
}

export function relativeNames(rows: () => readonly SessionIndexRow[]): HandleNamer {
  return (identity) => {
    const live = rows().filter((row) => !row.meta.deleted)
    const parent = identity.parentId === null ? null : live.find((row) => row.meta.id === identity.parentId) ?? null
    const children = live.filter((row) => row.meta.parentSessionId === identity.id).sort((a, b) => (a.meta.ordinal ?? 0) - (b.meta.ordinal ?? 0))
    return [
      ...(parent === null ? [] : [{ name: PARENT_NAME, label: `${parent.meta.kind} "${parent.meta.title ?? parent.meta.id}"`, read: false, write: true, state: null, source: { kind: RELATIVE_KIND, ref: parent.meta.id } }]),
      ...children.map((row) => ({ name: threadName(row.meta.ordinal), label: `thread "${row.meta.title ?? row.meta.id}"`, read: true, write: true, state: exitState(row.meta), source: { kind: RELATIVE_KIND, ref: row.meta.id } })),
    ]
  }
}

function exitState(meta: FoldedMeta): string | null {
  if (meta.exit === undefined) return null
  return `${meta.exit.ok ? 'exited ok' : 'exited, could not finish'}: ${meta.exit.summary.split('\n')[0]}`
}

export function relativeSource(deps: RelativesDeps): HandleSource {
  const source = async (ref: string): Promise<HandleSource> => conversationSource(await deps.fold(ref), ROOT_BRANCH_ID)
  return {
    kind: RELATIVE_KIND,
    unit: '条',
    defaultLimit: CONVERSATION_DEFAULT_LIMIT,
    takesGift: true,
    extent: async (row) => (await source(row.source.ref)).extent(row),
    read: async (row, from, count) => (await source(row.source.ref)).read(row, from, count),
    write: async (row, input) => written(deps, row.name, row.source.ref, input),
    stop: async (row, { caller }) => stopped(deps, row.name, row.source.ref, caller.sessionId),
  }
}

async function stopped(deps: RelativesDeps, name: string, targetId: string, callerId: string): Promise<string> {
  const say = (key: string, values: Readonly<Record<string, string | number>> = {}): string => deps.texts.section(SESSION_HANDLES_TEXT_FILE, key, { name, ...values })
  if ((await deps.identity(targetId)).parentId !== callerId) throw new Error(say('not-stoppable'))
  const { running, calls } = await deps.stop(callerId, targetId)
  if (running) return say(calls === 0 ? 'session-stopped' : 'session-stopped-with-calls', { calls })
  return say(calls === 0 ? 'session-idle' : 'session-idle-with-calls', { calls })
}

async function written(deps: RelativesDeps, name: string, targetId: string, input: HandleWrite): Promise<string> {
  const say = (key: string, values: Readonly<Record<string, string | number>> = {}): string => deps.texts.section(SESSION_HANDLES_TEXT_FILE, key, { name, ...values })
  if ((input.text ?? '').trim().length === 0 && input.files.length === 0 && input.gift === null) throw new Error(say('session-empty'))
  const target = await deps.identity(targetId)
  const callerName = deps.namesOf(target).find((entry) => entry.source.kind === RELATIVE_KIND && entry.source.ref === input.caller.sessionId)?.name ?? input.caller.sessionId
  const readable = input.files.filter((file) => isTextFileName(file.name))
  const slips: string[] = []
  for (const gift of [...(input.gift === null ? [] : [input.gift]), ...readable.map(giftOfFile)]) {
    slips.push(slipOf(gift, await deps.receive(targetId, gift, { from: callerName, note: input.text }), callerName, say))
  }
  const text = [say('written-header', { name: callerName }), ...(input.text === null ? [] : [input.text]), ...slips].join('\n')
  const sent = await deps.send(input.caller.sessionId, targetId, { text, attachments: input.files.filter((file) => !readable.includes(file)).map((file) => ({ path: file.path })), source: `session:${input.caller.sessionId}` })
  if ('held' in sent) return say('session-held', { limit: HOP_LIMIT })
  return say(sent.steered ? 'session-steered' : sent.queued ? 'session-queued' : 'session-started')
}

function giftOfFile(file: NoticeAttachment): HandleGift {
  return { source: { kind: OUTPUT_HANDLE_KIND, ref: file.path }, label: file.name, file: file.path, live: false, byUser: false }
}

function slipOf(gift: HandleGift, received: ReceivedGift, from: string, say: (key: string, values: Readonly<Record<string, string | number>>) => string): string {
  const { name, lines, bytes, text } = received
  const origin = gift.byUser ? say('gift-by-user', {}) : say('gift-by-session', { from })
  const known = { name, label: gift.label, origin }
  if (gift.live) return say('gift-live', known)
  return text === null ? say('gift', { ...known, size: sizeText(bytes), lines }) : say('gift-whole', { ...known, text })
}

function sizeText(bytes: number): string {
  return bytes < 1024 * 1024 ? `${Math.ceil(bytes / 1024)}KB` : `${(bytes / 1024 / 1024).toFixed(1)}MB`
}
