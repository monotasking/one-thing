import { describe, expect, it } from 'vitest'
import { base64Head, imageFactsOf } from '../image-size.js'
import { IMAGE_TOKENS_EACH, imageTokensOf, mediaTokensOf } from '../token-count.js'

const SAMPLES = {
  'image/gif': 'R0lGODlhAgADAIAAAAAAAP///ywAAAAAAgADAAACAoRRADs=',
  'image/webp': 'UklGRiIAAABXRUJQVlA4IBYAAAAwAQCdASoBAAEADsD+JaQAA3AAAAAA',
}
const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x04, 0x4a, 0x46, 0xff, 0xc0, 0x00, 0x0b, 0x08, 0x00, 0x20, 0x00, 0x40, 0x01, 0x01, 0x11, 0x00, 0xff, 0xda, 0x00, 0x02, 0x12, 0xff, 0xd9])

describe('imageFactsOf', () => {
  it('GIF、WebP、JPEG 的类型与宽高', () => {
    expect(imageFactsOf(Buffer.from(SAMPLES['image/gif'], 'base64'))).toEqual({ mime: 'image/gif', width: 2, height: 3, whole: true })
    expect(imageFactsOf(Buffer.from(SAMPLES['image/webp'], 'base64'))).toEqual({ mime: 'image/webp', width: 1, height: 1, whole: true })
    expect(imageFactsOf(JPEG)).toEqual({ mime: 'image/jpeg', width: 64, height: 32, whole: true })
  })

  it('截断的都不算完整,不是图片答 null', () => {
    expect(imageFactsOf(JPEG.subarray(0, -2))?.whole).toBe(false)
    expect(imageFactsOf(JPEG.subarray(0, 10))?.whole).toBe(false)
    expect(imageFactsOf(Buffer.from(SAMPLES['image/webp'], 'base64').subarray(0, 34))?.whole).toBe(false)
    expect(imageFactsOf(Buffer.from('hello world!'))).toBeNull()
  })
})

/** 一张宽 w、高 h 的 PNG 文件头(IHDR 之后没有数据块,只够读尺寸)。 */
function pngHead(width: number, height: number): Buffer {
  const head = Buffer.alloc(33)
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52]).copy(head)
  head.writeUInt32BE(width, 16)
  head.writeUInt32BE(height, 20)
  return head
}

describe('PNG 与 base64 开头', () => {
  it('PNG 读宽高;没有 IEND 不算完整,加上就完整', () => {
    expect(imageFactsOf(pngHead(1440, 900))).toEqual({ mime: 'image/png', width: 1440, height: 900, whole: false })
    expect(imageFactsOf(Buffer.concat([pngHead(2, 3), Buffer.from('IEND')]))?.whole).toBe(true)
  })

  it('base64Head 与 Buffer 解出来的开头一样;只解要的字节数;填充和坏字停下', () => {
    const bytes = Buffer.from(Array.from({ length: 300 }, (_, i) => (i * 37) % 256))
    const data = bytes.toString('base64')
    expect(Buffer.from(base64Head(data, 300))).toEqual(bytes)
    expect(base64Head(data, 30).length).toBe(30)
    expect(Buffer.from(base64Head(SAMPLES['image/gif'], 1000))).toEqual(Buffer.from(SAMPLES['image/gif'], 'base64'))
    expect(base64Head('!!!!', 10).length).toBe(0)
    expect(imageFactsOf(base64Head(pngHead(640, 480).toString('base64'), 64))).toMatchObject({ width: 640, height: 480 })
  })
})

describe('图片按尺寸折 token(token-count)', () => {
  it('每 28×28 一个 token,向上取整;封顶 IMAGE_TOKENS_EACH;读不出尺寸按封顶', () => {
    expect(imageTokensOf(pngHead(280, 140).toString('base64'))).toBe(50)
    expect(imageTokensOf(pngHead(300, 30).toString('base64'))).toBe(11 * 2)
    expect(imageTokensOf(pngHead(1568, 980).toString('base64'))).toBe(IMAGE_TOKENS_EACH)
    expect(imageTokensOf('A'.repeat(1000))).toBe(IMAGE_TOKENS_EACH)
    expect(mediaTokensOf({ kind: 'image', mime: 'image/png', name: 'shot.png', data: pngHead(56, 56).toString('base64') })).toBe(4)
  })
})

