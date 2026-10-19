import { createDecipheriv } from 'node:crypto'
import { afterEach, describe, expect, it } from 'vitest'
import { createManualClock } from '@onething/backend-next/clock'
import type { ExtensionApi } from '@onething/backend-next/extension'
import { noopLogger } from '@onething/backend-next/logging'
import { ILINK_UPLOAD_FILE, ILINK_UPLOAD_IMAGE } from '../wechat-ilink.js'
import { WECHAT_CDN_BASE, WechatUploadError, cdnBaseOf, encryptMedia, mediaItemOf, paddedSize, uploadMedia, uploadUrlOf, type WechatMedia } from '../wechat-media.js'
import { FAKE_BOT_TOKEN, aesKeyHexOf, md5Of, startFakeIlink, type FakeIlink } from './wechat-fake-ilink.js'

let fake: FakeIlink | null = null

afterEach(async () => {
  await fake?.close()
  fake = null
})

const api = { clock: createManualClock(0), log: noopLogger } as unknown as ExtensionApi

async function upload(media: WechatMedia): Promise<{ ilink: FakeIlink; uploaded: Awaited<ReturnType<typeof uploadMedia>> }> {
  const ilink = fake = fake ?? await startFakeIlink()
  const base = { base: ilink.base, pinned: true }
  const uploaded = await uploadMedia({ api, ilink: base, login: { base: ilink.base, botToken: FAKE_BOT_TOKEN }, signal: new AbortController().signal }, 'wx-1', media)
  return { ilink, uploaded }
}

const png = (): WechatMedia => ({ name: 'shot.png', mime: 'image/png', bytes: Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64') })
const report = (size = 4_000): WechatMedia => ({ name: '报告.pdf', mime: 'application/pdf', bytes: Buffer.from(Array.from({ length: size }, (_, i) => i % 251)) })

describe('发文件与图片:iLink 的 CDN 上传', () => {
  it('getuploadurl 带明文大小、明文 MD5、AES-128-ECB 补齐后的密文大小、十六进制钥匙、对方 id、不要缩略图;图片 media_type 1、别的 3;CDN 收到的是密文,用那把钥匙解开与原文件逐字节相同', async () => {
    for (const media of [png(), report()]) {
      const { ilink, uploaded } = await upload(media)
      const request = ilink.requests.filter((entry) => entry.path === '/ilink/bot/getuploadurl').at(-1)?.body
      expect(request).toMatchObject({
        media_type: media.mime === 'image/png' ? ILINK_UPLOAD_IMAGE : ILINK_UPLOAD_FILE, to_user_id: 'wx-1', rawsize: media.bytes.length, rawfilemd5: md5Of(media.bytes),
        filesize: paddedSize(media.bytes.length), no_need_thumb: true, aeskey: uploaded.aesKeyHex,
      })
      expect(ilink.requests.filter((entry) => entry.path === '/ilink/bot/getuploadurl').at(-1)?.authorization).toBe(`Bearer ${FAKE_BOT_TOKEN}`)
      const stored = ilink.uploads.at(-1)!
      expect(stored.plain.equals(media.bytes)).toBe(true)
      expect(stored.cipherBytes).toBe(paddedSize(media.bytes.length))
      expect(stored.cipherBytes).not.toBe(media.bytes.length)
      expect(uploaded).toEqual({ downloadParam: stored.downloadParam, aesKeyHex: stored.aesKeyHex, rawSize: media.bytes.length, cipherSize: paddedSize(media.bytes.length) })
    }
  })

  it('消息里带的是那次上传得到的媒体引用:图片 image_item(mid_size 是密文大小),文件 file_item(file_name、len 是明文字节数);aes_key 照官方插件是十六进制钥匙串的 base64', async () => {
    const { uploaded } = await upload(png())
    const image = mediaItemOf(png(), uploaded)
    expect(image).toEqual({ type: 2, image_item: { media: { encrypt_query_param: uploaded.downloadParam, aes_key: Buffer.from(uploaded.aesKeyHex).toString('base64'), encrypt_type: 1 }, mid_size: uploaded.cipherSize } })
    expect(aesKeyHexOf(image.type === 2 ? image.image_item.media.aes_key : '')).toBe(uploaded.aesKeyHex)
    const doc = report()
    const { uploaded: docUploaded } = await upload(doc)
    expect(mediaItemOf(doc, docUploaded)).toEqual({ type: 4, file_item: { media: { encrypt_query_param: docUploaded.downloadParam, aes_key: Buffer.from(docUploaded.aesKeyHex).toString('base64'), encrypt_type: 1 }, file_name: '报告.pdf', len: String(doc.bytes.length) } })
  })

  it('getuploadurl 给完整上传地址就用它;CDN 答 5xx 重试(最多 3 次),答 4xx 立即放弃且不重试;回答头没有 x-encrypted-param 也算没成', async () => {
    const ilink = fake = await startFakeIlink()
    ilink.fullUploadUrls(true)
    const media = report(100)
    expect((await upload(media)).uploaded.downloadParam).toBe(ilink.uploads.at(-1)?.downloadParam)
    ilink.cdnStatuses([500, 502])
    await upload(media)
    expect(ilink.count('/c2c/upload')).toBe(1 + 3)
    ilink.cdnStatuses([403])
    await expect(upload(media)).rejects.toMatchObject({ name: 'WechatUploadError', retry: false, message: 'CDN 上传答 HTTP 403' })
    expect(ilink.count('/c2c/upload')).toBe(1 + 3 + 1)
    ilink.cdnStatuses([500, 500, 500])
    await expect(upload(media)).rejects.toMatchObject({ retry: true, message: 'CDN 上传答 HTTP 500' })
  })

  it('改道到本机假 iLink 时只往它上面传:CDN 基址是 <假 iLink>/c2c,getuploadurl 给的完整地址不在它上面就退回用 upload_param 拼,两样都没有就不传;没改道时用官方 CDN', () => {
    const pinned = { base: 'http://127.0.0.1:9', pinned: true }
    expect(cdnBaseOf(pinned)).toBe('http://127.0.0.1:9/c2c')
    expect(cdnBaseOf({ base: 'https://ilinkai.weixin.qq.com', pinned: false })).toBe(WECHAT_CDN_BASE)
    expect(uploadUrlOf({ uploadParam: 'p 1', uploadFullUrl: 'https://cdn.example/up' }, 'k', pinned)).toBe('http://127.0.0.1:9/c2c/upload?encrypted_query_param=p%201&filekey=k')
    expect(uploadUrlOf({ uploadParam: null, uploadFullUrl: 'http://127.0.0.1:9/c2c/upload?x=1' }, 'k', pinned)).toBe('http://127.0.0.1:9/c2c/upload?x=1')
    expect(() => uploadUrlOf({ uploadParam: null, uploadFullUrl: 'https://cdn.example/up' }, 'k', pinned)).toThrow(WechatUploadError)
    expect(uploadUrlOf({ uploadParam: null, uploadFullUrl: 'https://cdn.example/up' }, 'k', { base: 'https://ilinkai.weixin.qq.com', pinned: false })).toBe('https://cdn.example/up')
  })

  it('AES-128-ECB(PKCS7):密文长度按 16 字节补齐,正好整块时多补一整块;同一把钥匙解得回原文', () => {
    const key = Buffer.alloc(16, 7)
    for (const size of [0, 1, 15, 16, 17, 4_096]) {
      const plain = Buffer.alloc(size, 3)
      const cipher = encryptMedia(plain, key)
      expect(cipher.length).toBe(paddedSize(size))
      const decipher = createDecipheriv('aes-128-ecb', key, null)
      expect(Buffer.concat([decipher.update(cipher), decipher.final()]).equals(plain)).toBe(true)
    }
    expect(paddedSize(16)).toBe(32)
  })
})
