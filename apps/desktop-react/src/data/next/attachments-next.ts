import type { ResolvedSegment } from '../../references/segment'
import { t } from '../../i18n'
import { messageOf } from '../kernel'


export type AttachmentInput = { readonly path: string } | { readonly name: string; readonly mime: string; readonly data: string }

export interface OutgoingAttachment {
  readonly input: AttachmentInput
  readonly name: string
  readonly kind: 'image' | 'document' | 'other'
}

export interface ModelInputs {
  readonly image: boolean
  readonly document: boolean
}

const MIME_BY_EXTENSION: ReadonlyMap<string, string> = new Map([
  ['png', 'image/png'],
  ['jpg', 'image/jpeg'],
  ['jpeg', 'image/jpeg'],
  ['gif', 'image/gif'],
  ['webp', 'image/webp'],
  ['pdf', 'application/pdf'],
])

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

export function mentionedFilePaths(segments: readonly ResolvedSegment[] | undefined): string[] {
  const paths: string[] = []
  for (const segment of segments ?? []) {
    if (segment.kindId !== 'file') continue
    const path = (segment.value as { path?: unknown } | null)?.path
    if (typeof path === 'string' && path && !paths.includes(path)) paths.push(path)
  }
  return paths
}

export interface AttachmentIo {
  readonly pathOf: (file: File) => string | undefined
  readonly mimeOf: (file: File) => string
  readonly readBase64: (file: File) => Promise<string>
}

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

export function refusedByModel(attachments: readonly OutgoingAttachment[], inputs: ModelInputs): OutgoingAttachment | undefined {
  return attachments.find((attachment) => (attachment.kind === 'image' && !inputs.image) || (attachment.kind === 'document' && !inputs.document))
}

export function needsModelInputs(attachments: readonly OutgoingAttachment[]): boolean {
  return attachments.some((attachment) => attachment.kind !== 'other')
}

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
