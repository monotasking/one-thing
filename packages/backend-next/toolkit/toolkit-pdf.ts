import { inflateSync } from 'node:zlib'

export const PDF_MIME = 'application/pdf'

const PDF_HEAD = '%PDF-'
const INFLATED_LIMIT_BYTES = 32 * 1024 * 1024

export function isPdf(head: Buffer): boolean {
  return head.toString('latin1', 0, PDF_HEAD.length) === PDF_HEAD
}

export function pdfPagesOf(bytes: Buffer): number | null {
  const raw = bytes.toString('latin1')
  if (!raw.includes('%%EOF') || /\/Encrypt\s*(\d+\s+\d+\s+R|<<)/.test(raw)) return null
  const pages = [raw, ...packedObjects(bytes, raw)].reduce((sum, text) => sum + pageObjectsIn(text), 0)
  return pages === 0 ? null : pages
}

function pageObjectsIn(text: string): number {
  return text.match(/\/Type\s*\/Page(?![A-Za-z])/g)?.length ?? 0
}

function packedObjects(bytes: Buffer, raw: string): readonly string[] {
  return [...raw.matchAll(/\/ObjStm\b[^]{0,400}?stream\r?\n/g)].flatMap((match) => {
    try {
      return [inflateSync(bytes.subarray(match.index + match[0].length), { maxOutputLength: INFLATED_LIMIT_BYTES }).toString('latin1')]
    } catch {
      return []
    }
  })
}
