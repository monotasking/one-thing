import { z } from 'zod'
import type { PermissionDecision } from '@onething/contract/session-records'
import type { ExtensionApi } from '@onething/backend-next/extension'

export const WECHAT_ASK_MEMORY = 20
export const ASK_HANDLED_REPLY = '这条授权已经处理过了'
export const ASK_REFUSED_REPLY = '这条授权不能在微信里批,请到 onething 里处理'
export const ASK_ALLOWED_REPLY = '已允许'
export const ASK_DENIED_REPLY = '已拒绝'
const APPROVALS_FILE = 'approvals.json'
const ALLOW_DIGIT = '1'
const DENY_DIGIT = '2'

const EFFECT_WORDS: ReadonlyMap<string, string> = new Map([
  ['fs_read', '读文件'],
  ['fs_write', '写文件'],
  ['shell_exec', '跑命令'],
  ['session_write', '往会话里发话'],
  ['mcp_call', '调 MCP 工具'],
  ['mcp_consent', '答应 MCP 服务器的请求'],
])

const askSchema = z.object({
  n: z.number().int().positive(),
  sessionId: z.string(),
  requestId: z.string(),
  source: z.string(),
  what: z.string(),
  title: z.string(),
  closed: z.boolean(),
  acknowledged: z.boolean(),
})
const peerAsksSchema = z.object({ next: z.number().int().positive(), asks: z.array(askSchema) })
const approvalsFileSchema = z.record(z.string(), peerAsksSchema)

export type WechatAsk = z.infer<typeof askSchema>

type PeerAsks = z.infer<typeof peerAsksSchema>

export interface ApprovalReply {
  readonly n: number | null
  readonly decision: PermissionDecision
}

export type ApprovalVerdict =
  | { readonly kind: 'chat' }
  | { readonly kind: 'answer'; readonly ask: WechatAsk; readonly decision: PermissionDecision }
  | { readonly kind: 'which'; readonly waiting: readonly WechatAsk[] }
  | { readonly kind: 'handled'; readonly ask: WechatAsk }
  | { readonly kind: 'unknown'; readonly n: number; readonly waiting: readonly WechatAsk[] }

export interface AskFacts {
  readonly sessionId: string
  readonly requestId: string
  readonly source: string
  readonly effects: readonly string[]
  readonly title: string
}

export function effectWords(effects: readonly string[]): string {
  const words = [...new Set(effects.map((effect) => EFFECT_WORDS.get(effect) ?? effect))]
  return words.length === 0 ? '做一件要授权的事' : words.join('、')
}

export function parseApprovalReply(text: string): ApprovalReply | null {
  const normalized = text.normalize('NFKC').trim()
  const bare = /^([12])$/.exec(normalized)
  if (bare !== null) return { n: null, decision: decisionOf(bare[1]) }
  const numbered = /^#?\s*(\d{1,6})\s+([12])$/.exec(normalized)
  if (numbered === null) return null
  return { n: Number.parseInt(numbered[1], 10), decision: decisionOf(numbered[2]) }
}

function decisionOf(digit: string): PermissionDecision {
  return digit === ALLOW_DIGIT ? 'allow' : 'deny'
}

export function approvalVerdict(asks: readonly WechatAsk[], text: string): ApprovalVerdict {
  const reply = parseApprovalReply(text)
  if (reply === null) return { kind: 'chat' }
  const waiting = asks.filter((ask) => !ask.closed)
  if (reply.n === null) {
    if (waiting.length === 1) return { kind: 'answer', ask: waiting[0], decision: reply.decision }
    if (waiting.length > 1) return { kind: 'which', waiting }
    const latest = asks.at(-1)
    return latest !== undefined && !latest.acknowledged ? { kind: 'handled', ask: latest } : { kind: 'chat' }
  }
  const ask = asks.find((entry) => entry.n === reply.n)
  if (ask === undefined) return waiting.length > 0 ? { kind: 'unknown', n: reply.n, waiting } : { kind: 'chat' }
  return ask.closed ? { kind: 'handled', ask } : { kind: 'answer', ask, decision: reply.decision }
}

export function askPrompt(ask: WechatAsk, numbered: boolean): string {
  const asked = `【${ask.source}】要${ask.what}:${ask.title}`
  return numbered
    ? `#${ask.n} ${asked}。回「${ask.n} ${ALLOW_DIGIT}」允许,回「${ask.n} ${DENY_DIGIT}」拒绝`
    : `${asked}。回 ${ALLOW_DIGIT} 允许,回 ${DENY_DIGIT} 拒绝`
}

export function whichPrompt(waiting: readonly WechatAsk[]): string {
  const lines = waiting.map((ask) => `#${ask.n} 【${ask.source}】要${ask.what}:${ask.title}`)
  return [`现在有 ${waiting.length} 条授权在等,不知道你答的是哪一条;回「编号 ${ALLOW_DIGIT}」允许、「编号 ${DENY_DIGIT}」拒绝:`, ...lines].join('\n')
}

export function unknownNumberReply(n: number, waiting: readonly WechatAsk[]): string {
  return `没有编号 ${n} 的授权;在等的是 ${waiting.map((ask) => `#${ask.n}`).join('、')}`
}

export function answeredReply(decision: PermissionDecision): string {
  return decision === 'allow' ? ASK_ALLOWED_REPLY : ASK_DENIED_REPLY
}

export class WechatApprovals {
  private writing: Promise<void> = Promise.resolve()

  private constructor(private readonly api: ExtensionApi, private peers: Readonly<Record<string, PeerAsks>>) {}

  static async open(api: ExtensionApi): Promise<WechatApprovals> {
    const parsed = approvalsFileSchema.safeParse(await api.storage.readJson('truth', APPROVALS_FILE).catch(() => null))
    return new WechatApprovals(api, parsed.success ? parsed.data : {})
  }

  verdict(peerId: string, text: string): ApprovalVerdict {
    return approvalVerdict(this.peers[peerId]?.asks ?? [], text)
  }

  async waiting(sessionId: string, requestId: string): Promise<boolean> {
    const known = Object.values(this.peers).some((peer) => peer.asks.some((ask) => !ask.closed && ask.sessionId === sessionId && ask.requestId === requestId))
    if (!known) return false
    if (await this.stillOpen(sessionId, requestId)) return true
    await this.close(sessionId, requestId)
    return false
  }

  async add(peerId: string, facts: AskFacts): Promise<{ readonly ask: WechatAsk; readonly numbered: boolean }> {
    const peer = this.peers[peerId] ?? { next: 1, asks: [] }
    const known = peer.asks.find((entry) => entry.sessionId === facts.sessionId && entry.requestId === facts.requestId)
    if (known !== undefined) return { ask: known, numbered: peer.asks.some((entry) => !entry.closed && entry.n !== known.n) }
    const decided = !(await this.stillOpen(facts.sessionId, facts.requestId))
    const ask: WechatAsk = {
      n: peer.next, sessionId: facts.sessionId, requestId: facts.requestId, source: facts.source, what: effectWords(facts.effects), title: facts.title,
      closed: decided, acknowledged: decided,
    }
    const numbered = peer.asks.some((entry) => !entry.closed)
    await this.write(peerId, { next: peer.next + 1, asks: [...peer.asks, ask] })
    return { ask, numbered }
  }

  async close(sessionId: string, requestId: string): Promise<void> {
    for (const [peerId, peer] of Object.entries(this.peers)) {
      if (!peer.asks.some((ask) => !ask.closed && ask.sessionId === sessionId && ask.requestId === requestId)) continue
      await this.write(peerId, { ...peer, asks: peer.asks.map((ask) => (ask.sessionId === sessionId && ask.requestId === requestId ? { ...ask, closed: true } : ask)) })
    }
  }

  async settle(peerId: string, n: number): Promise<void> {
    const peer = this.peers[peerId]
    if (peer === undefined) return
    await this.write(peerId, { ...peer, asks: peer.asks.map((ask) => (ask.n === n ? { ...ask, closed: true, acknowledged: true } : ask)) })
  }

  async acknowledge(peerId: string): Promise<void> {
    const peer = this.peers[peerId]
    if (peer === undefined || peer.asks.every((ask) => !ask.closed || ask.acknowledged)) return
    await this.write(peerId, { ...peer, asks: peer.asks.map((ask) => (ask.closed ? { ...ask, acknowledged: true } : ask)) })
  }

  async refresh(): Promise<void> {
    for (const peer of Object.values(this.peers)) {
      for (const ask of peer.asks) {
        if (!ask.closed && !(await this.stillOpen(ask.sessionId, ask.requestId))) await this.close(ask.sessionId, ask.requestId)
      }
    }
  }

  async clear(): Promise<void> {
    this.peers = {}
    await this.persist()
  }

  flushed(): Promise<void> {
    return this.writing
  }

  private async stillOpen(sessionId: string, requestId: string): Promise<boolean> {
    const folded = await this.api.sessions.get(sessionId).catch(() => null)
    const permission = folded?.permissions.find((p) => p.requestId === requestId)
    return permission !== undefined && permission.decision === null
  }

  private write(peerId: string, peer: PeerAsks): Promise<void> {
    const open = peer.asks.filter((ask) => !ask.closed)
    const closed = peer.asks.filter((ask) => ask.closed).slice(-WECHAT_ASK_MEMORY)
    const kept = peer.asks.filter((ask) => open.includes(ask) || closed.includes(ask))
    this.peers = { ...this.peers, [peerId]: { next: peer.next, asks: kept } }
    return this.persist()
  }

  private persist(): Promise<void> {
    const snapshot = this.peers
    const run = this.writing.then(() => this.api.storage.writeJson('truth', APPROVALS_FILE, snapshot))
    this.writing = run.catch((err: unknown) => { this.api.log.warn('wechat approvals write failed', { err }) })
    return this.writing
  }
}
