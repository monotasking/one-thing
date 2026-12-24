import { createDecipheriv, createHash } from 'node:crypto'
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'

export interface FakeIlinkRequest {
  readonly path: string
  readonly authorization: string | null
  readonly body: Record<string, unknown> | null
}

export interface FakeIlinkMedia {
  readonly kind: 'image' | 'file'
  readonly downloadParam: string
  readonly aesKey: string
  readonly encryptType: number | null
  readonly name: string | null
  readonly len: string | null
  readonly midSize: number | null
}

export interface FakeIlinkSent {
  readonly to: string
  readonly contextToken: string
  readonly text: string
  readonly media?: FakeIlinkMedia
}

export interface FakeIlinkUpload {
  readonly uploadParam: string
  readonly downloadParam: string
  readonly filekey: string
  readonly mediaType: number
  readonly to: string
  readonly rawSize: number
  readonly rawMd5: string
  readonly cipherSize: number
  readonly aesKeyHex: string
  readonly cipherBytes: number
  readonly plain: Buffer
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

export interface FakeIlinkTyping {
  readonly to: string
  readonly ticket: string
  readonly status: number
}

export interface FakeIlink {
  readonly base: string
  readonly typings: FakeIlinkTyping[]
  typingRets(rets: readonly number[]): void
  readonly requests: FakeIlinkRequest[]
  readonly sent: FakeIlinkSent[]
  readonly uploads: FakeIlinkUpload[]
  readonly clientIds: string[]
  count(path: string): number
  confirm(fields?: Record<string, unknown>): void
  qrcodeStatus(fields: Record<string, unknown>): void
  deliver(messages: readonly FakeIlinkMessage[]): void
  stale(times?: number): void
  sendRets(rets: readonly number[]): void
  holdSends(status: number | null, to?: string): void
  cdnStatuses(statuses: readonly number[]): void
  fullUploadUrls(on: boolean): void
  close(): Promise<void>
}

export const FAKE_BOT_TOKEN = 'fake-bot-token-0001'
export const FAKE_OWNER_ID = 'owner-1'

export function textMessage(id: number, from: string, text: string, extra: Partial<FakeIlinkMessage> = {}): FakeIlinkMessage {
  return { message_id: id, from_user_id: from, message_type: 1, context_token: `ctx-${id}`, nickname: '小王', item_list: [{ type: 1, text_item: { text } }], ...extra }
}

export function aesKeyHexOf(aesKey: string): string {
  return Buffer.from(aesKey, 'base64').toString('ascii')
}

interface PendingUpload {
  readonly uploadParam: string
  readonly filekey: string
  readonly mediaType: number
  readonly to: string
  readonly rawSize: number
  readonly rawMd5: string
  readonly cipherSize: number
  readonly aesKeyHex: string
}

function batchesRead(cursor: unknown): number {
  const match = typeof cursor === 'string' ? /^buf-(\d+)$/.exec(cursor) : null
  return match === null ? 0 : Number(match[1])
}

export async function startFakeIlink(): Promise<FakeIlink> {
  const requests: FakeIlinkRequest[] = []
  const sent: FakeIlinkSent[] = []
  const uploads: FakeIlinkUpload[] = []
  const clientIds: string[] = []
  const typings: FakeIlinkTyping[] = []
  const typingRets: number[] = []
  const batches: Array<readonly FakeIlinkMessage[]> = []
  const rets: number[] = []
  const cdn: number[] = []
  const pendingUploads = new Map<string, PendingUpload>()
  const holdsFor = new Map<string, number>()
  const state = { status: { status: 'wait' } as Record<string, unknown>, stale: 0, base: '', hold: null as number | null, fullUrls: false, uploadCount: 0 }
  const json = (res: ServerResponse, value: unknown, headers: Record<string, string> = {}): void => {
    res.writeHead(200, { 'content-type': 'application/json', ...headers })
    res.end(JSON.stringify(value))
  }
  const later = (res: ServerResponse, value: () => unknown): void => {
    setTimeout(() => { if (!res.writableEnded) json(res, value()) }, 15)
  }
  const upload = (url: URL, raw: Buffer, res: ServerResponse): void => {
    const pending = pendingUploads.get(url.searchParams.get('encrypted_query_param') ?? '')
    const status = cdn.shift() ?? 200
    if (pending === undefined || pending.filekey !== url.searchParams.get('filekey')) {
      res.writeHead(400, { 'x-error-message': 'unknown upload' })
      res.end()
      return
    }
    if (status !== 200) {
      res.writeHead(status)
      res.end()
      return
    }
    const decipher = createDecipheriv('aes-128-ecb', Buffer.from(pending.aesKeyHex, 'hex'), null)
    const plain = Buffer.concat([decipher.update(raw), decipher.final()])
    state.uploadCount += 1
    const downloadParam = `dl-${state.uploadCount}`
    uploads.push({ ...pending, downloadParam, cipherBytes: raw.length, plain })
    res.writeHead(200, { 'x-encrypted-param': downloadParam })
    res.end()
  }
  const send = (body: Record<string, unknown> | null, res: ServerResponse): void => {
    const msg = (body?.msg ?? {}) as { to_user_id?: string; context_token?: string; client_id?: string; item_list?: Array<Record<string, unknown>> }
    const hold = holdsFor.get(msg.to_user_id ?? '') ?? state.hold
    if (hold !== null) {
      res.writeHead(hold)
      res.end()
      return
    }
    const ret = rets.shift() ?? 0
    if (ret !== 0) return json(res, { ret })
    clientIds.push(msg.client_id ?? '')
    const item = msg.item_list?.[0] ?? {}
    const base = { to: msg.to_user_id ?? '', contextToken: msg.context_token ?? '' }
    if (item.type === 2 || item.type === 4) {
      const holder = (item.type === 2 ? item.image_item : item.file_item) as { media?: { encrypt_query_param?: string; aes_key?: string; encrypt_type?: number }; file_name?: string; len?: string; mid_size?: number }
      sent.push({
        ...base, text: '',
        media: {
          kind: item.type === 2 ? 'image' : 'file', downloadParam: holder.media?.encrypt_query_param ?? '', aesKey: holder.media?.aes_key ?? '', encryptType: holder.media?.encrypt_type ?? null,
          name: holder.file_name ?? null, len: holder.len ?? null, midSize: holder.mid_size ?? null,
        },
      })
    } else {
      sent.push({ ...base, text: (item.text_item as { text?: string } | undefined)?.text ?? '' })
    }
    json(res, { ret: 0 })
  }
  const handle = (req: IncomingMessage, res: ServerResponse, raw: Buffer): void => {
    const url = new URL(req.url ?? '/', 'http://127.0.0.1')
    if (url.pathname === '/c2c/upload') {
      requests.push({ path: url.pathname, authorization: req.headers.authorization ?? null, body: null })
      upload(url, raw, res)
      return
    }
    let body: Record<string, unknown> | null = null
    try { body = raw.length === 0 ? null : JSON.parse(raw.toString('utf8')) as Record<string, unknown> } catch { body = null }
    requests.push({ path: url.pathname, authorization: req.headers.authorization ?? null, body })
    if (url.pathname === '/ilink/bot/get_bot_qrcode') return json(res, { qrcode: 'qr-1', qrcode_img_content: 'https://fake.weixin.test/qr/qr-1' })
    if (url.pathname === '/ilink/bot/get_qrcode_status') return later(res, () => state.status)
    if (url.pathname === '/ilink/bot/getupdates') {
      if (state.stale > 0) {
        state.stale -= 1
        return json(res, { ret: -14, errcode: -14, errmsg: 'session timeout' })
      }
      const read = batchesRead(body?.get_updates_buf)
      const batch = batches[read]
      if (batch !== undefined) return json(res, { ret: 0, msgs: batch, get_updates_buf: `buf-${read + 1}` })
      return later(res, () => ({ ret: 0, msgs: [], get_updates_buf: `buf-${read}` }))
    }
    if (url.pathname === '/ilink/bot/getuploadurl') {
      const request = body ?? {}
      const uploadParam = `up-${pendingUploads.size + 1}`
      const filekey = String(request.filekey ?? '')
      pendingUploads.set(uploadParam, {
        uploadParam, filekey, mediaType: Number(request.media_type), to: String(request.to_user_id ?? ''), rawSize: Number(request.rawsize), rawMd5: String(request.rawfilemd5 ?? ''),
        cipherSize: Number(request.filesize), aesKeyHex: String(request.aeskey ?? ''),
      })
      return json(res, state.fullUrls
        ? { upload_full_url: `${state.base}/c2c/upload?encrypted_query_param=${uploadParam}&filekey=${encodeURIComponent(filekey)}` }
        : { upload_param: uploadParam })
    }
    if (url.pathname === '/ilink/bot/sendmessage') return send(body, res)
    if (url.pathname === '/ilink/bot/getconfig') return json(res, { ret: 0, typing_ticket: `ticket-${String(body?.ilink_user_id)}` })
    if (url.pathname === '/ilink/bot/sendtyping') {
      const ret = typingRets.shift() ?? 0
      if (ret === 0) typings.push({ to: String(body?.ilink_user_id), ticket: String(body?.typing_ticket), status: Number(body?.status) })
      return json(res, { ret })
    }
    res.writeHead(404)
    res.end()
  }
  const server = createServer((req, res) => {
    const chunks: Buffer[] = []
    req.on('data', (chunk: Buffer) => { chunks.push(chunk) })
    req.on('end', () => handle(req, res, Buffer.concat(chunks)))
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()))
  const address = server.address()
  state.base = `http://127.0.0.1:${typeof address === 'object' && address !== null ? address.port : 0}`
  return {
    base: state.base,
    requests,
    sent,
    uploads,
    clientIds,
    typings,
    typingRets: (next) => { typingRets.push(...next) },
    count: (path) => requests.filter((request) => request.path === path).length,
    confirm: (fields = {}) => {
      state.status = { status: 'confirmed', bot_token: FAKE_BOT_TOKEN, baseurl: state.base, ilink_bot_id: 'bot-1@im.bot', ilink_user_id: FAKE_OWNER_ID, ...fields }
    },
    qrcodeStatus: (fields) => { state.status = fields },
    deliver: (messages) => { batches.push(messages) },
    stale: (times = Number.POSITIVE_INFINITY) => { state.stale = times },
    sendRets: (next) => { rets.push(...next) },
    holdSends: (status, to) => {
      if (to === undefined) state.hold = status
      else if (status === null) holdsFor.delete(to)
      else holdsFor.set(to, status)
    },
    cdnStatuses: (statuses) => { cdn.push(...statuses) },
    fullUploadUrls: (on) => { state.fullUrls = on },
    close: () => new Promise((resolve) => {
      server.closeAllConnections()
      server.close(() => resolve())
    }),
  }
}

export function md5Of(bytes: Buffer): string {
  return createHash('md5').update(bytes).digest('hex')
}
