export interface ImageFacts {
  readonly mime: string
  readonly width: number
  readonly height: number
  readonly whole: boolean
}

export const IMAGE_HEAD_BYTES = 12

const PNG_HEAD = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
const JPEG_FRAMES: ReadonlySet<number> = new Set([0xc0, 0xc1, 0xc2, 0xc3, 0xc5, 0xc6, 0xc7, 0xc9, 0xca, 0xcb, 0xcd, 0xce, 0xcf])

export function imageMimeOf(head: Buffer): string | null {
  if (head.subarray(0, PNG_HEAD.length).equals(PNG_HEAD)) return 'image/png'
  if (head[0] === 0xff && head[1] === 0xd8 && head[2] === 0xff) return 'image/jpeg'
  if (/^GIF8[79]a/.test(head.toString('latin1', 0, 6))) return 'image/gif'
  if (head.toString('latin1', 0, 4) === 'RIFF' && head.toString('latin1', 8, 12) === 'WEBP') return 'image/webp'
  return null
}

export function imageFactsOf(bytes: Buffer): ImageFacts | null {
  const mime = imageMimeOf(bytes.subarray(0, IMAGE_HEAD_BYTES))
  if (mime === null) return null
  const measured = MEASURES[mime](bytes)
  return measured === null ? { mime, width: 0, height: 0, whole: false } : { mime, ...measured, whole: measured.whole && measured.width > 0 && measured.height > 0 }
}

type Measured = Omit<ImageFacts, 'mime'>

const MEASURES: Readonly<Record<string, (bytes: Buffer) => Measured | null>> = {
  'image/png': (bytes) => (bytes.length < 24 ? null : { width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20), whole: bytes.lastIndexOf('IEND', undefined, 'latin1') !== -1 }),
  'image/jpeg': jpeg,
  'image/gif': (bytes) => (bytes.length < 10 ? null : { width: bytes.readUInt16LE(6), height: bytes.readUInt16LE(8), whole: bytes.includes(0x3b, Math.max(10, bytes.length - 16)) }),
  'image/webp': webp,
}

function jpeg(bytes: Buffer): Measured | null {
  let at = 2
  while (at + 9 <= bytes.length) {
    if (bytes[at] !== 0xff) return null
    const marker = bytes[at + 1]
    if (marker === 0xff) {
      at += 1
      continue
    }
    if (JPEG_FRAMES.has(marker)) return { width: bytes.readUInt16BE(at + 7), height: bytes.readUInt16BE(at + 5), whole: bytes.lastIndexOf(Buffer.from([0xff, 0xd9])) > at }
    at += 2 + bytes.readUInt16BE(at + 2)
  }
  return null
}

function webp(bytes: Buffer): Measured | null {
  if (bytes.length < 30) return null
  const whole = bytes.readUInt32LE(4) + 8 <= bytes.length
  const chunk = bytes.toString('latin1', 12, 16)
  if (chunk === 'VP8X') return { width: bytes.readUIntLE(24, 3) + 1, height: bytes.readUIntLE(27, 3) + 1, whole }
  if (chunk === 'VP8 ') return { width: bytes.readUInt16LE(26) & 0x3fff, height: bytes.readUInt16LE(28) & 0x3fff, whole }
  if (chunk !== 'VP8L') return null
  const packed = bytes.readUInt32LE(21)
  return { width: (packed & 0x3fff) + 1, height: ((packed >>> 14) & 0x3fff) + 1, whole }
}
