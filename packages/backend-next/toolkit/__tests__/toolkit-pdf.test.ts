import { deflateSync } from 'node:zlib'
import { describe, expect, it } from 'vitest'
import { isPdf, pdfPagesOf } from '../toolkit-pdf.js'

const PAGE = '<< /Type /Page /Parent 2 0 R >>'
const plain = (body: string): Buffer => Buffer.from(`%PDF-1.7\n${body}\n%%EOF\n`, 'latin1')

describe('pdfPagesOf', () => {
  it('数页对象,不把 /Pages 与 /PageLabel 数进去', () => {
    expect(pdfPagesOf(plain(`<< /Type /Pages /Count 2 >> ${PAGE} ${PAGE.replace('Type /Page', 'Type/Page')} << /Type /PageLabel >>`))).toBe(2)
  })

  it('页对象压在对象流里也数得到', () => {
    const packed = deflateSync(Buffer.from(`${PAGE}\n${PAGE}\n${PAGE}`))
    const head = Buffer.from(`%PDF-1.7\n5 0 obj << /Type /ObjStm /Filter /FlateDecode /Length ${packed.length} >>\nstream\r\n`, 'latin1')
    expect(pdfPagesOf(Buffer.concat([head, packed, Buffer.from('\nendstream endobj\n%%EOF\n')]))).toBe(3)
  })

  it('没写完的、加密的、数不出页的都答 null', () => {
    expect(pdfPagesOf(Buffer.from(`%PDF-1.7\n${PAGE}`))).toBeNull()
    expect(pdfPagesOf(plain(`${PAGE} trailer << /Encrypt 9 0 R >>`))).toBeNull()
    expect(pdfPagesOf(plain('<< /Type /Catalog >>'))).toBeNull()
  })

  it('按文件头认', () => {
    expect(isPdf(plain(PAGE))).toBe(true)
    expect(isPdf(Buffer.from('读 %PDF-'))).toBe(false)
  })
})
