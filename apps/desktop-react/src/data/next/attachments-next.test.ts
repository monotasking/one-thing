import { describe, expect, it } from 'vitest'
import { t } from '../../i18n'
import type { ResolvedSegment } from '../../references/segment'
import {
  kindOfMime,
  mentionedFilePaths,
  mimeOfName,
  needsModelInputs,
  outgoingAttachments,
  refusedByModel,
  sendFailureText,
  type AttachmentIo,
} from './attachments-next'

/**
 * 新后端的附件摆成契约的形(S4-b 笔 9,纯函数):@ 出来的文件按 `{path}` 引用、拖进来的有路径就引用没路径交字节、
 * 同一条路径只交一次;模型卡收不收得了;后端的附件错误换成人话。
 */

const fileSeg = (path: string): ResolvedSegment => ({ kindId: 'file', value: { kind: 'fileRef', path } })
const dirSeg = (path: string): ResolvedSegment => ({ kindId: 'dir', value: { kind: 'dirRef', path } })
const text = (value: string): ResolvedSegment => ({ kindId: null, value: { kind: 'text', text: value } })

function io(paths: ReadonlyMap<File, string>): AttachmentIo {
  return {
    pathOf: (file) => paths.get(file),
    mimeOf: (file) => file.type || 'application/octet-stream',
    readBase64: async (file) => `b64:${file.name}`,
  }
}

describe('attachments-next:摆成契约的形', () => {
  it('@ 出来的文件按 {path} 引用;目录那一种不是附件;同一条路径只算一次', () => {
    expect(mentionedFilePaths([text('看 '), fileSeg('/w/a.ts'), dirSeg('/w/src'), fileSeg('/w/a.ts'), fileSeg('/w/b.png')])).toEqual(['/w/a.ts', '/w/b.png'])
    expect(mentionedFilePaths(undefined)).toEqual([])
  })

  it('拖进来的:宿主答得出路径就引用,答不出(粘贴的截图)交字节;先 @ 了又拖了同一个文件只交一次', async () => {
    const onDisk = new File(['png'], 'shot.png', { type: 'image/png' })
    const pasted = new File(['png'], 'clip.png', { type: 'image/png' })
    const sameAsMention = new File(['ts'], 'a.ts', { type: 'text/plain' })
    const paths = new Map([
      [onDisk, '/Users/me/shot.png'],
      [sameAsMention, '/w/a.ts'],
    ])
    const out = await outgoingAttachments([fileSeg('/w/a.ts')], [onDisk, pasted, sameAsMention], io(paths))
    expect(out.map((a) => a.input)).toEqual([
      { path: '/w/a.ts' },
      { path: '/Users/me/shot.png' },
      { name: 'clip.png', mime: 'image/png', data: 'b64:clip.png' },
    ])
    expect(out.map((a) => [a.name, a.kind])).toEqual([
      ['a.ts', 'other'],
      ['shot.png', 'image'],
      ['clip.png', 'image'],
    ])
  })

  it('认 mime:四种图片与 PDF 按扩展名认,别的不认(后端按文件头嗅,它说了算)', () => {
    expect(mimeOfName('/a/b.JPG')).toBe('image/jpeg')
    expect(mimeOfName('x.pdf')).toBe('application/pdf')
    expect(mimeOfName('x.ts')).toBeUndefined()
    expect(mimeOfName('Makefile')).toBeUndefined()
    expect(kindOfMime('image/webp')).toBe('image')
    expect(kindOfMime('application/pdf')).toBe('document')
    expect(kindOfMime('text/plain')).toBe('other')
    expect(kindOfMime(undefined)).toBe('other')
  })
})

describe('attachments-next:模型收不收得了', () => {
  it('图片要 inputs.image、PDF 要 inputs.document;文本永远可以;答收不了的第一件', () => {
    const image = { input: { path: '/a.png' }, name: 'a.png', kind: 'image' as const }
    const pdf = { input: { path: '/b.pdf' }, name: 'b.pdf', kind: 'document' as const }
    const code = { input: { path: '/c.ts' }, name: 'c.ts', kind: 'other' as const }
    expect(refusedByModel([code, image, pdf], { image: false, document: false })).toBe(image)
    expect(refusedByModel([code, image, pdf], { image: true, document: false })).toBe(pdf)
    expect(refusedByModel([code, image, pdf], { image: true, document: true })).toBeUndefined()
    expect(needsModelInputs([code])).toBe(false)
    expect(needsModelInputs([code, pdf])).toBe(true)
  })
})

describe('attachments-next:发不出去时那句话', () => {
  it('附件那几种具名错误换一句人话,别的照抄原话', () => {
    expect(sendFailureText({ code: 'ATTACHMENT_TOO_LARGE', message: '附件超过 32MB:/x' })).toBe(t('chat.nextAttachmentTooLarge'))
    expect(sendFailureText({ code: 'ATTACHMENT_UNSUPPORTED_BY_MODEL', message: '…' })).toBe(t('chat.nextAttachmentModelRefused'))
    expect(sendFailureText({ code: 'ATTACHMENT_NOT_FOUND', message: '…' })).toBe(t('chat.nextAttachmentGone'))
    expect(sendFailureText({ code: 'ATTACHMENT_TEXT_TOO_LARGE', message: '…' })).toBe(t('chat.nextAttachmentTextTooLarge'))
    expect(sendFailureText(new Error('没有这个会话'))).toBe('没有这个会话')
  })
})
