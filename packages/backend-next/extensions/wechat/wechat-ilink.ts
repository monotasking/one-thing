import { randomBytes } from 'node:crypto'

export const ILINK_DEFAULT_BASE = 'https://ilinkai.weixin.qq.com'
export const ILINK_BASE_ENV = 'ONETHING_NEXT_WECHAT_ILINK_BASE'
export const ILINK_STALE_TOKEN = -14
export const ILINK_RATE_LIMITED = -2

const LOOPBACK_BASE = /^http:\/\/127\.0\.0\.1:\d{1,5}$/
const ILINK_APP_ID = 'bot'
const ILINK_CHANNEL_VERSION = '2.4.6'
const ILINK_BOT_AGENT = 'onething/0.0.0'
const ILINK_BOT_TYPE = '3'
const ILINK_TEXT_ITEM = 1
const ILINK_IMAGE_ITEM = 2
const ILINK_FILE_ITEM = 4
const ILINK_BOT_MESSAGE = 2
const ILINK_MESSAGE_FINISHED = 2
const ILINK_ENCRYPT_PACKED = 1

export const ILINK_UPLOAD_IMAGE = 1
export const ILINK_UPLOAD_FILE = 3

export const ILINK_TYPING_ON = 1
export const ILINK_TYPING_OFF = 2

export type IlinkTyping = typeof ILINK_TYPING_ON | typeof ILINK_TYPING_OFF

export interface IlinkBase {
  readonly base: string
  readonly pinned: boolean
}

export type IlinkBaseChoice = IlinkBase & { readonly ignored: boolean }

export function ilinkBaseFrom(value: string | undefined): IlinkBaseChoice {
  if (value === undefined || value.length === 0) return { base: ILINK_DEFAULT_BASE, pinned: false, ignored: false }
  if (!LOOPBACK_BASE.test(value)) return { base: ILINK_DEFAULT_BASE, pinned: false, ignored: true }
  return { base: value, pinned: true, ignored: false }
}

export function redirectBaseOf(host: string | undefined): string | null {
  const trimmed = host?.trim().replace(/\/+$/, '')
  if (trimmed === undefined || trimmed.length === 0) return null
  return /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed.replace(/^\/+/, '')}`
}

export interface IlinkQrcode {
  readonly qrcode: string
  readonly content: string
}

export interface IlinkQrcodeStatus {
  readonly status: string
  readonly botToken: string | null
  readonly baseUrl: string | null
  readonly botId: string | null
  readonly userId: string | null
  readonly redirectHost: string | null
}

export interface IlinkMessage {
  readonly message_id?: number | string
  readonly seq?: number
  readonly from_user_id?: string
  readonly group_id?: string
  readonly message_type?: number
  readonly create_time_ms?: number
  readonly context_token?: string
  readonly item_list?: ReadonlyArray<{ readonly type?: number; readonly text_item?: { readonly text?: string } }>
  readonly [field: string]: unknown
}

export interface IlinkUpdates {
  readonly ret: number | null
  readonly errcode: number | null
  readonly messages: readonly IlinkMessage[]
  readonly cursor: string | null
  readonly longPollMs: number | null
}

export interface IlinkSent {
  readonly ret: number | null
}

export interface IlinkCdnMedia {
  readonly encrypt_query_param: string
  readonly aes_key: string
  readonly encrypt_type: typeof ILINK_ENCRYPT_PACKED
}

export type IlinkItem =
  | { readonly type: typeof ILINK_TEXT_ITEM; readonly text_item: { readonly text: string } }
  | { readonly type: typeof ILINK_IMAGE_ITEM; readonly image_item: { readonly media: IlinkCdnMedia; readonly mid_size: number } }
  | { readonly type: typeof ILINK_FILE_ITEM; readonly file_item: { readonly media: IlinkCdnMedia; readonly file_name: string; readonly len: string } }

export interface IlinkUploadRequest {
  readonly filekey: string
  readonly mediaType: typeof ILINK_UPLOAD_IMAGE | typeof ILINK_UPLOAD_FILE
  readonly toUserId: string
  readonly rawSize: number
  readonly rawMd5: string
  readonly cipherSize: number
  readonly aesKeyHex: string
}

export interface IlinkUploadTarget {
  readonly uploadParam: string | null
  readonly uploadFullUrl: string | null
}

export class IlinkHttpError extends Error {
  constructor(readonly label: string, readonly status: number) {
    super(`iLink ${label} 答 HTTP ${status}`)
    this.name = 'IlinkHttpError'
  }
}

export class IlinkShapeError extends Error {
  constructor(readonly label: string) {
    super(`iLink ${label} 答的不是认得的形状`)
    this.name = 'IlinkShapeError'
  }
}

export function isStale(updates: IlinkUpdates): boolean {
  return updates.ret === ILINK_STALE_TOKEN || updates.errcode === ILINK_STALE_TOKEN
}

export function isFailure(updates: IlinkUpdates): boolean {
  return (updates.ret !== null && updates.ret !== 0) || (updates.errcode !== null && updates.errcode !== 0)
}

export function isGroupMessage(message: IlinkMessage): boolean {
  return typeof message.group_id === 'string' && message.group_id.length > 0
}

export function textItem(text: string): IlinkItem {
  return { type: ILINK_TEXT_ITEM, text_item: { text } }
}

export function imageItem(media: IlinkCdnMedia, cipherSize: number): IlinkItem {
  return { type: ILINK_IMAGE_ITEM, image_item: { media, mid_size: cipherSize } }
}

export function fileItem(media: IlinkCdnMedia, name: string, rawSize: number): IlinkItem {
  return { type: ILINK_FILE_ITEM, file_item: { media, file_name: name, len: String(rawSize) } }
}

export function cdnMedia(downloadParam: string, aesKeyHex: string): IlinkCdnMedia {
  return { encrypt_query_param: downloadParam, aes_key: Buffer.from(aesKeyHex, 'utf8').toString('base64'), encrypt_type: ILINK_ENCRYPT_PACKED }
}

export function isFromBot(message: IlinkMessage): boolean {
  return message.message_type === ILINK_BOT_MESSAGE
}

export function textOf(message: IlinkMessage): string | null {
  const item = message.item_list?.find((entry) => entry.type === ILINK_TEXT_ITEM && typeof entry.text_item?.text === 'string' && entry.text_item.text.length > 0)
  return item?.text_item?.text ?? null
}

export async function fetchQrcode(base: string, signal: AbortSignal): Promise<IlinkQrcode> {
  const data = await readJson(await fetch(`${base}/ilink/bot/get_bot_qrcode?bot_type=${ILINK_BOT_TYPE}`, { headers: headers(), signal }), 'get_bot_qrcode')
  const qrcode = stringField(data, 'qrcode')
  const content = stringField(data, 'qrcode_img_content')
  if (qrcode === null || content === null) throw new IlinkShapeError('get_bot_qrcode')
  return { qrcode, content }
}

export async function fetchQrcodeStatus(base: string, qrcode: string, signal: AbortSignal): Promise<IlinkQrcodeStatus> {
  const url = new URL(`${base}/ilink/bot/get_qrcode_status`)
  url.searchParams.set('qrcode', qrcode)
  const data = await readJson(await fetch(url, { headers: headers(), signal }), 'get_qrcode_status')
  const status = stringField(data, 'status')
  if (status === null) throw new IlinkShapeError('get_qrcode_status')
  return {
    status,
    botToken: stringField(data, 'bot_token'),
    baseUrl: stringField(data, 'baseurl'),
    botId: stringField(data, 'ilink_bot_id'),
    userId: stringField(data, 'ilink_user_id'),
    redirectHost: stringField(data, 'redirect_host'),
  }
}

export async function fetchUpdates(base: string, botToken: string, cursor: string, signal: AbortSignal): Promise<IlinkUpdates> {
  const response = await fetch(`${base}/ilink/bot/getupdates`, {
    method: 'POST', headers: headers(botToken), signal,
    body: JSON.stringify({ get_updates_buf: cursor, base_info: baseInfo() }),
  })
  const data = await readJson(response, 'getupdates')
  const messages = data.msgs
  return {
    ret: numberField(data, 'ret'),
    errcode: numberField(data, 'errcode'),
    messages: Array.isArray(messages) ? messages.filter((m): m is IlinkMessage => typeof m === 'object' && m !== null) : [],
    cursor: stringField(data, 'get_updates_buf'),
    longPollMs: numberField(data, 'longpolling_timeout_ms'),
  }
}

export async function postItem(base: string, botToken: string, message: { readonly to: string; readonly contextToken: string; readonly clientId: string; readonly item: IlinkItem }, signal: AbortSignal): Promise<IlinkSent> {
  const response = await fetch(`${base}/ilink/bot/sendmessage`, {
    method: 'POST', headers: headers(botToken), signal,
    body: JSON.stringify({
      msg: {
        from_user_id: '', to_user_id: message.to, client_id: message.clientId, message_type: ILINK_BOT_MESSAGE, message_state: ILINK_MESSAGE_FINISHED, context_token: message.contextToken,
        item_list: [message.item],
      },
      base_info: baseInfo(),
    }),
  })
  return { ret: numberField(await readJson(response, 'sendmessage'), 'ret') }
}

export async function fetchTypingTicket(base: string, botToken: string, peer: { readonly to: string; readonly contextToken: string }, signal: AbortSignal): Promise<string | null> {
  const response = await fetch(`${base}/ilink/bot/getconfig`, {
    method: 'POST', headers: headers(botToken), signal,
    body: JSON.stringify({ ilink_user_id: peer.to, context_token: peer.contextToken, base_info: baseInfo() }),
  })
  return stringField(await readJson(response, 'getconfig'), 'typing_ticket')
}

export async function postTyping(base: string, botToken: string, typing: { readonly to: string; readonly ticket: string; readonly status: IlinkTyping }, signal: AbortSignal): Promise<IlinkSent> {
  const response = await fetch(`${base}/ilink/bot/sendtyping`, {
    method: 'POST', headers: headers(botToken), signal,
    body: JSON.stringify({ ilink_user_id: typing.to, typing_ticket: typing.ticket, status: typing.status, base_info: baseInfo() }),
  })
  return { ret: numberField(await readJson(response, 'sendtyping'), 'ret') }
}

export async function requestUploadUrl(base: string, botToken: string, request: IlinkUploadRequest, signal: AbortSignal): Promise<IlinkUploadTarget> {
  const response = await fetch(`${base}/ilink/bot/getuploadurl`, {
    method: 'POST', headers: headers(botToken), signal,
    body: JSON.stringify({
      filekey: request.filekey, media_type: request.mediaType, to_user_id: request.toUserId,
      rawsize: request.rawSize, rawfilemd5: request.rawMd5, filesize: request.cipherSize, no_need_thumb: true, aeskey: request.aesKeyHex,
      base_info: baseInfo(),
    }),
  })
  const data = await readJson(response, 'getuploadurl')
  const full = stringField(data, 'upload_full_url')?.trim() ?? ''
  const target = { uploadParam: stringField(data, 'upload_param'), uploadFullUrl: full.length > 0 ? full : null }
  if (target.uploadParam === null && target.uploadFullUrl === null) throw new IlinkShapeError('getuploadurl')
  return target
}

function headers(botToken?: string): Record<string, string> {
  return {
    'Content-Type': 'application/json',
    AuthorizationType: 'ilink_bot_token',
    'X-WECHAT-UIN': Buffer.from(String(randomBytes(4).readUInt32BE(0))).toString('base64'),
    'iLink-App-Id': ILINK_APP_ID,
    'iLink-App-ClientVersion': String(clientVersion(ILINK_CHANNEL_VERSION)),
    ...(botToken === undefined ? {} : { Authorization: `Bearer ${botToken}` }),
  }
}

function baseInfo(): Record<string, string> {
  return { channel_version: ILINK_CHANNEL_VERSION, bot_agent: ILINK_BOT_AGENT }
}

function clientVersion(version: string): number {
  const [major = 0, minor = 0, patch = 0] = version.split('.').map((part) => Number.parseInt(part, 10)).map((part) => (Number.isFinite(part) ? part : 0))
  return ((major & 0xff) << 16) | ((minor & 0xff) << 8) | (patch & 0xff)
}

async function readJson(response: Response, label: string): Promise<Record<string, unknown>> {
  const text = await response.text()
  if (!response.ok) throw new IlinkHttpError(label, response.status)
  let parsed: unknown
  try {
    parsed = text.length === 0 ? {} : JSON.parse(text)
  } catch {
    throw new IlinkShapeError(label)
  }
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) throw new IlinkShapeError(label)
  return parsed as Record<string, unknown>
}

function stringField(data: Record<string, unknown>, key: string): string | null {
  const value = data[key]
  return typeof value === 'string' && value.length > 0 ? value : null
}

function numberField(data: Record<string, unknown>, key: string): number | null {
  const value = data[key]
  return typeof value === 'number' && Number.isFinite(value) ? value : null
}
