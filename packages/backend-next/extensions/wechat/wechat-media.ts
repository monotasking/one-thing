import { createCipheriv, createHash, randomBytes } from 'node:crypto'
import type { ExtensionApi } from '@onething/backend-next/extension'
import { IlinkHttpError, ILINK_UPLOAD_FILE, ILINK_UPLOAD_IMAGE, cdnMedia, fileItem, imageItem, requestUploadUrl, type IlinkBase, type IlinkItem, type IlinkUploadTarget } from './wechat-ilink.js'
import type { WechatLogin } from './wechat-outbox.js'
import { deadline } from './wechat-wait.js'

export const WECHAT_CDN_BASE = 'https://novac2c.cdn.weixin.qq.com/c2c'
export const WECHAT_CDN_UPLOAD_ATTEMPTS = 3
const UPLOAD_URL_TIMEOUT_MS = 15_000
const CDN_UPLOAD_TIMEOUT_MS = 120_000
const AES_BLOCK_BYTES = 16
const AES_KEY_BYTES = 16

export interface WechatMedia {
  readonly name: string
  readonly mime: string
  readonly bytes: Buffer
}

export interface UploadedMedia {
  readonly downloadParam: string
  readonly aesKeyHex: string
  readonly rawSize: number
  readonly cipherSize: number
}

export interface WechatUploadDeps {
  readonly api: ExtensionApi
  readonly ilink: IlinkBase
  readonly login: WechatLogin
  readonly signal: AbortSignal
}

export class WechatUploadError extends Error {
  constructor(message: string, readonly retry: boolean) {
    super(message)
    this.name = 'WechatUploadError'
  }
}

export function isImage(mime: string): boolean {
  return mime.startsWith('image/')
}

export function paddedSize(rawSize: number): number {
  return Math.ceil((rawSize + 1) / AES_BLOCK_BYTES) * AES_BLOCK_BYTES
}

export function encryptMedia(plain: Buffer, key: Buffer): Buffer {
  const cipher = createCipheriv('aes-128-ecb', key, null)
  return Buffer.concat([cipher.update(plain), cipher.final()])
}

export function cdnBaseOf(ilink: IlinkBase): string {
  return ilink.pinned ? `${ilink.base}/c2c` : WECHAT_CDN_BASE
}

export function uploadUrlOf(target: IlinkUploadTarget, filekey: string, ilink: IlinkBase): string {
  if (target.uploadFullUrl !== null && (!ilink.pinned || target.uploadFullUrl.startsWith(`${ilink.base}/`))) return target.uploadFullUrl
  if (target.uploadParam === null) throw new WechatUploadError('getuploadurl 给的上传地址不在改道的假 iLink 上,不传', false)
  return `${cdnBaseOf(ilink)}/upload?encrypted_query_param=${encodeURIComponent(target.uploadParam)}&filekey=${encodeURIComponent(filekey)}`
}

export function mediaItemOf(media: WechatMedia, uploaded: UploadedMedia): IlinkItem {
  const ref = cdnMedia(uploaded.downloadParam, uploaded.aesKeyHex)
  return isImage(media.mime) ? imageItem(ref, uploaded.cipherSize) : fileItem(ref, media.name, uploaded.rawSize)
}

export async function uploadMedia(deps: WechatUploadDeps, peerId: string, media: WechatMedia): Promise<UploadedMedia> {
  const { api, ilink, login, signal } = deps
  const aesKey = randomBytes(AES_KEY_BYTES)
  const filekey = randomBytes(AES_KEY_BYTES).toString('hex')
  const rawSize = media.bytes.length
  const request = {
    filekey, mediaType: isImage(media.mime) ? ILINK_UPLOAD_IMAGE : ILINK_UPLOAD_FILE, toUserId: peerId,
    rawSize, rawMd5: createHash('md5').update(media.bytes).digest('hex'), cipherSize: paddedSize(rawSize), aesKeyHex: aesKey.toString('hex'),
  } as const
  const limit = deadline(api.clock, UPLOAD_URL_TIMEOUT_MS, signal)
  let target: IlinkUploadTarget
  try {
    target = await requestUploadUrl(login.base, login.botToken, request, limit.signal)
  } catch (err) {
    throw new WechatUploadError(limit.timedOut() ? 'getuploadurl 超时' : errorText(err), !(err instanceof IlinkHttpError && err.status < 500))
  } finally {
    limit.clear()
  }
  const cipher = encryptMedia(media.bytes, aesKey)
  const downloadParam = await postToCdn(api, uploadUrlOf(target, filekey, ilink), cipher, signal)
  return { downloadParam, aesKeyHex: request.aesKeyHex, rawSize, cipherSize: cipher.length }
}

async function postToCdn(api: ExtensionApi, url: string, cipher: Buffer, signal: AbortSignal): Promise<string> {
  let reason = 'CDN 上传没成'
  for (let attempt = 1; attempt <= WECHAT_CDN_UPLOAD_ATTEMPTS; attempt++) {
    if (signal.aborted) throw new WechatUploadError('扩展停了', true)
    const limit = deadline(api.clock, CDN_UPLOAD_TIMEOUT_MS, signal)
    try {
      const response = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/octet-stream' }, body: new Uint8Array(cipher), signal: limit.signal })
      await response.arrayBuffer().catch(() => null)
      if (response.status >= 400 && response.status < 500) throw new WechatUploadError(`CDN 上传答 HTTP ${response.status}`, false)
      const param = response.status === 200 ? response.headers.get('x-encrypted-param') : null
      if (param !== null && param.length > 0) return param
      reason = response.status === 200 ? 'CDN 上传的回答里没有 x-encrypted-param' : `CDN 上传答 HTTP ${response.status}`
    } catch (err) {
      if (err instanceof WechatUploadError) throw err
      reason = limit.timedOut() ? 'CDN 上传超时' : errorText(err)
    } finally {
      limit.clear()
    }
    api.log.warn('wechat cdn upload failed', { attempt, reason })
  }
  throw new WechatUploadError(reason, true)
}

function errorText(err: unknown): string {
  return err instanceof Error ? err.message : String(err)
}
