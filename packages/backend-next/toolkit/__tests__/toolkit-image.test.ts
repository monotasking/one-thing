import { describe, expect, it } from 'vitest'
import { imageFactsOf } from '../toolkit-image.js'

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
