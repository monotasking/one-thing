import type { ResolvedSegment } from '../../references/segment'
import { t } from '../../i18n'
import { messageOf } from '../kernel'

/**
 * **新后端的附件:发出去之前摆成契约的形**(S4-b 笔 9;正本 `docs/design/rewrite-2026-10/attachments.md` §1、
 * `desktop-data-layer.md` §6 笔 9)。纯函数一族,机器(`chat-machine-next.ts`)在发送那一刻调它们。
 *
 * ── 两个来处,两种形 ────────────────────────────────────────────────────
 *  · **@ 出来的文件**(输入框里那一枚文件引用,段的 `kindId === 'file'`):它本来就是一条绝对路径,按 `{path}` 引用 ——
 *    后端只记引用不拷字节,文件以后改了模型那头会被告知(`attachments.md` §3);目录那一种不是附件,不交;
 *  · **拖进来 / 粘贴进来的文件**(`File`):宿主答得出本机路径(`platform/host.filePathOf`,Electron 的
 *    `webUtils.getPathForFile`)就按 `{path}` 引用;答不出(粘贴的截图这类内存里的文件、浏览器壳)才交字节
 *    `{name, mime, data}`,后端写一次进会话的 `files/` 再记成引用。
 * 同一条路径只交一次(先 @ 了又拖了同一个文件)。
 *
 * ── 模型收不收得了 ──────────────────────────────────────────────────────
 * 图片与 PDF 要模型卡上 `inputs.image` / `inputs.document` 为真;文本永远可以。判据是 `refusedByModel`:
 * 机器在发送之前问一次会话的模型卡,收不了就当场说一句、不发(后端照样会拒,答 `ATTACHMENT_UNSUPPORTED_BY_MODEL`,
 * 这里只是让人不必等一个来回、也不留下一条半截的账)。认不出 mime 的路径(没扩展名、扩展名不认识)不在这里拦 ——
 * 后端按文件头嗅,它说了算。
 */

/** 契约 `session.send` 的一件附件。 */
export type AttachmentInput = { readonly path: string } | { readonly name: string; readonly mime: string; readonly data: string }

/** 一件要发的附件:交给后端的那一形,外加看模型收不收得了要用的两格。 */
export interface OutgoingAttachment {
  readonly input: AttachmentInput
  /** 说给人听的名字(文件名)。 */
  readonly name: string
  /** 按 mime 分的类;`other` = 文本或认不出(不拦)。 */
  readonly kind: 'image' | 'document' | 'other'
}

/** 模型卡上的那两格。 */
export interface ModelInputs {
  readonly image: boolean
  readonly document: boolean
}

/** 认得出的扩展名 → mime(只认模型能力位管得着的那几种:四种图片与 PDF;与后端嗅探的那张表同几种)。 */
const MIME_BY_EXTENSION: ReadonlyMap<string, string> = new Map([
  ['png', 'image/png'],
  ['jpg', 'image/jpeg'],
  ['jpeg', 'image/jpeg'],
  ['gif', 'image/gif'],
  ['webp', 'image/webp'],
  ['pdf', 'application/pdf'],
])

/** 按名字认 mime;认不出 = undefined。 */
export function mimeOfName(name: string): string | undefined {
  const dot = name.lastIndexOf('.')
  return dot < 0 ? undefined : MIME_BY_EXTENSION.get(name.slice(dot + 1).toLowerCase())
}

export function kindOfMime(mime: string | undefined): OutgoingAttachment['kind'] {
  if (mime === undefined) return 'other'
  if (mime.startsWith('image/')) return 'image'
  if (mime === 'application/pdf') return 'document'
  return 'other'
}

function baseName(path: string): string {
  const at = path.lastIndexOf('/')
  return at < 0 ? path : path.slice(at + 1)
}

/** 段里 @ 出来的文件(只认文件那一种;同一条路径只算一次,按出现的先后)。 */
export function mentionedFilePaths(segments: readonly ResolvedSegment[] | undefined): string[] {
  const paths: string[] = []
  for (const segment of segments ?? []) {
    if (segment.kindId !== 'file') continue
    const path = (segment.value as { path?: unknown } | null)?.path
    if (typeof path === 'string' && path && !paths.includes(path)) paths.push(path)
  }
  return paths
}

/** 摆附件要用的几口(测试换成假的):本机路径、文件的 mime、读字节。 */
export interface AttachmentIo {
  readonly pathOf: (file: File) => string | undefined
  readonly mimeOf: (file: File) => string
  readonly readBase64: (file: File) => Promise<string>
}

/** 这一条消息要交的附件:先 @ 出来的,再拖 / 粘贴进来的;同一条路径只交一次。 */
export async function outgoingAttachments(
  segments: readonly ResolvedSegment[] | undefined,
  files: readonly File[] | undefined,
  io: AttachmentIo,
): Promise<OutgoingAttachment[]> {
  const out: OutgoingAttachment[] = []
  const seen = new Set<string>()
  for (const path of mentionedFilePaths(segments)) {
    seen.add(path)
    out.push({ input: { path }, name: baseName(path), kind: kindOfMime(mimeOfName(path)) })
  }
  for (const file of files ?? []) {
    const path = io.pathOf(file)
    if (path !== undefined) {
      if (seen.has(path)) continue
      seen.add(path)
      out.push({ input: { path }, name: file.name, kind: kindOfMime(io.mimeOf(file)) })
      continue
    }
    const mime = io.mimeOf(file)
    out.push({ input: { name: file.name, mime, data: await io.readBase64(file) }, name: file.name, kind: kindOfMime(mime) })
  }
  return out
}

/** 模型收不了的第一件(图片要 `image`、PDF 要 `document`);都收得了 = undefined。 */
export function refusedByModel(attachments: readonly OutgoingAttachment[], inputs: ModelInputs): OutgoingAttachment | undefined {
  return attachments.find((attachment) => (attachment.kind === 'image' && !inputs.image) || (attachment.kind === 'document' && !inputs.document))
}

/** 这几件里有没有要问模型卡的(图片或 PDF)。 */
export function needsModelInputs(attachments: readonly OutgoingAttachment[]): boolean {
  return attachments.some((attachment) => attachment.kind !== 'other')
}

/**
 * 发不出去时那句话:附件那几种具名错误换成一句说清「现在怎么办」的话(后端的原话带着路径与契约词),别的照抄原话 ——
 * 具名错误的 message 就是后端那句原话,连不上后端这类也是一句人话。
 */
export function sendFailureText(error: unknown): string {
  const code = (error as { code?: unknown } | null)?.code
  switch (code) {
    case 'ATTACHMENT_NOT_FOUND':
      return t('chat.nextAttachmentGone')
    case 'ATTACHMENT_IS_DIRECTORY':
      return t('chat.nextAttachmentIsDirectory')
    case 'ATTACHMENT_TOO_LARGE':
      return t('chat.nextAttachmentTooLarge')
    case 'ATTACHMENT_TYPE_UNSUPPORTED':
      return t('chat.nextAttachmentTypeUnsupported')
    case 'ATTACHMENT_TEXT_TOO_LARGE':
      return t('chat.nextAttachmentTextTooLarge')
    case 'ATTACHMENT_UNSUPPORTED_BY_MODEL':
      return t('chat.nextAttachmentModelRefused')
    default:
      return messageOf(error)
  }
}
