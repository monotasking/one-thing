import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'

export interface FakeIlinkRequest {
  readonly path: string
  readonly authorization: string | null
  readonly body: Record<string, unknown> | null
}

export interface FakeIlinkSent {
  readonly to: string
  readonly contextToken: string
  readonly text: string
}

export interface FakeIlinkMessage {
  readonly message_id?: number
  readonly from_user_id?: string
  readonly group_id?: string
  readonly message_type?: number
  readonly context_token?: string
  readonly nickname?: string
  readonly item_list?: ReadonlyArray<{ readonly type: number; readonly text_item?: { readonly text: string } }>
}

export interface FakeIlink {
  readonly base: string
  readonly requests: FakeIlinkRequest[]
  readonly sent: FakeIlinkSent[]
  count(path: string): number
  confirm(fields?: Record<string, unknown>): void
  qrcodeStatus(fields: Record<string, unknown>): void
  deliver(messages: readonly FakeIlinkMessage[]): void
  stale(): void
  sendRets(rets: readonly number[]): void
  close(): Promise<void>
}

export const FAKE_BOT_TOKEN = 'fake-bot-token-0001'

export function textMessage(id: number, from: string, text: string, extra: Partial<FakeIlinkMessage> = {}): FakeIlinkMessage {
  return { message_id: id, from_user_id: from, message_type: 1, context_token: `ctx-${id}`, nickname: '小王', item_list: [{ type: 1, text_item: { text } }], ...extra }
}

export async function startFakeIlink(): Promise<FakeIlink> {
  const requests: FakeIlinkRequest[] = []
  const sent: FakeIlinkSent[] = []
  const batches: Array<readonly FakeIlinkMessage[]> = []
  const rets: number[] = []
  const state = { status: { status: 'wait' } as Record<string, unknown>, stale: false, cursor: 0, base: '' }
  const json = (res: ServerResponse, value: unknown): void => {
    res.writeHead(200, { 'content-type': 'application/json' })
    res.end(JSON.stringify(value))
  }
  const later = (res: ServerResponse, value: () => unknown): void => {
    setTimeout(() => { if (!res.writableEnded) json(res, value()) }, 15)
  }
  const handle = (req: IncomingMessage, res: ServerResponse, raw: string): void => {
    const url = new URL(req.url ?? '/', 'http://127.0.0.1')
    let body: Record<string, unknown> | null = null
    try { body = raw.length === 0 ? null : JSON.parse(raw) as Record<string, unknown> } catch { body = null }
    requests.push({ path: url.pathname, authorization: req.headers.authorization ?? null, body })
    if (url.pathname === '/ilink/bot/get_bot_qrcode') return json(res, { qrcode: 'qr-1', qrcode_img_content: 'https://fake.weixin.test/qr/qr-1' })
    if (url.pathname === '/ilink/bot/get_qrcode_status') return later(res, () => state.status)
    if (url.pathname === '/ilink/bot/getupdates') {
      if (state.stale) return json(res, { ret: -14, errcode: -14, errmsg: 'session timeout' })
      const batch = batches.shift()
      if (batch !== undefined) {
        state.cursor += 1
        return json(res, { ret: 0, msgs: batch, get_updates_buf: `buf-${state.cursor}` })
      }
      return later(res, () => ({ ret: 0, msgs: [], get_updates_buf: `buf-${state.cursor}` }))
    }
    if (url.pathname === '/ilink/bot/sendmessage') {
      const msg = (body?.msg ?? {}) as { to_user_id?: string; context_token?: string; item_list?: Array<{ text_item?: { text?: string } }> }
      const ret = rets.shift() ?? 0
      if (ret === 0) sent.push({ to: msg.to_user_id ?? '', contextToken: msg.context_token ?? '', text: msg.item_list?.[0]?.text_item?.text ?? '' })
      return json(res, { ret })
    }
    res.writeHead(404)
    res.end()
  }
  const server = createServer((req, res) => {
    let raw = ''
    req.on('data', (chunk: Buffer) => { raw += chunk.toString('utf8') })
    req.on('end', () => handle(req, res, raw))
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()))
  const address = server.address()
  state.base = `http://127.0.0.1:${typeof address === 'object' && address !== null ? address.port : 0}`
  return {
    base: state.base,
    requests,
    sent,
    count: (path) => requests.filter((request) => request.path === path).length,
    confirm: (fields = {}) => {
      state.status = { status: 'confirmed', bot_token: FAKE_BOT_TOKEN, baseurl: state.base, ilink_bot_id: 'bot-1@im.bot', ilink_user_id: 'owner-1', ...fields }
    },
    qrcodeStatus: (fields) => { state.status = fields },
    deliver: (messages) => { batches.push(messages) },
    stale: () => { state.stale = true },
    sendRets: (next) => { rets.push(...next) },
    close: () => new Promise((resolve) => {
      server.closeAllConnections()
      server.close(() => resolve())
    }),
  }
}
