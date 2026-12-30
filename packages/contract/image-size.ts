/**
 * 认图片格式、读宽高(只看文件头,不解码像素)。后端的 read 工具判图、token 估算按尺寸折算都用这一份;
 * 只用 Uint8Array,不引 node,浏览器里也能跑。
 */
export interface ImageFacts {
  readonly mime: string
  readonly width: number
  readonly height: number
  readonly whole: boolean
}

export const IMAGE_HEAD_BYTES = 12

const PNG_HEAD = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]
const JPEG_FRAMES: ReadonlySet<number> = new Set([0xc0, 0xc1, 0xc2, 0xc3, 0xc5, 0xc6, 0xc7, 0xc9, 0xca, 0xcb, 0xcd, 0xce, 0xcf])

export function imageMimeOf(head: Uint8Array): string | null {
  if (PNG_HEAD.every((byte, i) => head[i] === byte)) return 'image/png'
  if (head[0] === 0xff && head[1] === 0xd8 && head[2] === 0xff) return 'image/jpeg'
  if (/^GIF8[79]a/.test(latin1(head, 0, 6))) return 'image/gif'
  if (latin1(head, 0, 4) === 'RIFF' && latin1(head, 8, 12) === 'WEBP') return 'image/webp'
  return null
}

export function imageFactsOf(bytes: Uint8Array): ImageFacts | null {
  const mime = imageMimeOf(bytes.subarray(0, IMAGE_HEAD_BYTES))
  if (mime === null) return null
  const measured = MEASURES[mime](bytes, new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength))
  return measured === null ? { mime, width: 0, height: 0, whole: false } : { mime, ...measured, whole: measured.whole && measured.width > 0 && measured.height > 0 }
}

type Measured = Omit<ImageFacts, 'mime'>

const MEASURES: Readonly<Record<string, (bytes: Uint8Array, view: DataView) => Measured | null>> = {
  'image/png': (bytes, view) => (bytes.length < 24 ? null : { width: view.getUint32(16), height: view.getUint32(20), whole: lastIndexOf(bytes, [0x49, 0x45, 0x4e, 0x44]) !== -1 }),
  'image/jpeg': jpeg,
  'image/gif': (bytes, view) => (bytes.length < 10 ? null : { width: view.getUint16(6, true), height: view.getUint16(8, true), whole: bytes.subarray(Math.max(10, bytes.length - 16)).includes(0x3b) }),
  'image/webp': webp,
}

function jpeg(bytes: Uint8Array, view: DataView): Measured | null {
  let at = 2
  while (at + 9 <= bytes.length) {
    if (bytes[at] !== 0xff) return null
    const marker = bytes[at + 1]
    if (marker === 0xff) {
      at += 1
      continue
    }
    if (JPEG_FRAMES.has(marker)) return { width: view.getUint16(at + 7), height: view.getUint16(at + 5), whole: lastIndexOf(bytes, [0xff, 0xd9]) > at }
    at += 2 + view.getUint16(at + 2)
  }
  return null
}

function webp(bytes: Uint8Array, view: DataView): Measured | null {
  if (bytes.length < 30) return null
  const whole = view.getUint32(4, true) + 8 <= bytes.length
  const chunk = latin1(bytes, 12, 16)
  const uint24 = (at: number): number => view.getUint16(at, true) + (bytes[at + 2] << 16)
  if (chunk === 'VP8X') return { width: uint24(24) + 1, height: uint24(27) + 1, whole }
  if (chunk === 'VP8 ') return { width: view.getUint16(26, true) & 0x3fff, height: view.getUint16(28, true) & 0x3fff, whole }
  if (chunk !== 'VP8L') return null
  const packed = view.getUint32(21, true)
  return { width: (packed & 0x3fff) + 1, height: ((packed >>> 14) & 0x3fff) + 1, whole }
}

function latin1(bytes: Uint8Array, start: number, end: number): string {
  return String.fromCharCode(...bytes.subarray(start, end))
}

function lastIndexOf(bytes: Uint8Array, needle: readonly number[]): number {
  let at = bytes.lastIndexOf(needle[0], bytes.length - needle.length)
  while (at >= 0 && !needle.every((byte, i) => bytes[at + i] === byte)) at = at === 0 ? -1 : bytes.lastIndexOf(needle[0], at - 1)
  return at
}

const BASE64_DIGITS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/'
const BASE64_VALUE: ReadonlyMap<string, number> = new Map([...BASE64_DIGITS].map((digit, value) => [digit, value]))

/** 只解 base64 的开头一段(四个字一组,遇到填充或不认得的字就停),用来读文件头。 */
export function base64Head(data: string, maxBytes: number): Uint8Array {
  const chars = Math.min(data.length - (data.length % 4), Math.ceil(maxBytes / 3) * 4)
  const out: number[] = []
  for (let at = 0; at + 4 <= chars; at += 4) {
    const values = [0, 1, 2, 3].map((i) => BASE64_VALUE.get(data[at + i]) ?? -1)
    if (values[0] < 0 || values[1] < 0) break
    out.push((values[0] << 2) | (values[1] >> 4))
    if (values[2] < 0) break
    out.push(((values[1] & 15) << 4) | (values[2] >> 2))
    if (values[3] < 0) break
    out.push(((values[2] & 3) << 6) | values[3])
  }
  return Uint8Array.from(out)
}

export interface ImageSize {
  readonly width: number
  readonly height: number
}

const SIZE_HEAD_BYTES = [1024, 64 * 1024] as const

export function base64ImageSize(data: string): ImageSize | null {
  for (const bytes of SIZE_HEAD_BYTES) {
    const facts = imageFactsOf(base64Head(data, bytes))
    if (facts !== null && facts.width > 0 && facts.height > 0) return { width: facts.width, height: facts.height }
  }
  return null
}
