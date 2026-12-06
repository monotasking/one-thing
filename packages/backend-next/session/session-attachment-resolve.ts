import { createHash } from 'node:crypto'
import { promises as fs } from 'node:fs'
import path from 'node:path'
import type { Attachment, Ref } from '@onething/contract/shapes'
import type { HistoryMessage, HistoryPart, ModelContentPart, ModelMessage, SessionEnvironment } from '@onething/contract/stages'
import type { ExtensionTexts } from '@onething/backend-next/extension'
import type { BlobStore } from '@onething/backend-next/storage'
import { insideWorkdir } from '@onething/backend-next/toolkit'
import { ATTACHMENT_OTHER_TEXT_MAX_BYTES, attachmentKindOf, type AttachmentInputs, type AttachmentKind } from './session-attachments.js'

const UNKNOWN_MIME = 'application/octet-stream'

export const SESSION_ATTACHMENT_TEXT_FILE = 'session/session-attachment-resolve.md'

export interface ResolveIO {
  readFile(path: string): Promise<Buffer | null>
  readBlob(hash: string): Promise<Buffer>
  readonly inputs: AttachmentInputs
  readonly reference: AttachmentReference | null
  readonly texts: ExtensionTexts
}

export interface AttachmentReference {
  readonly workdir: string | null
  readonly canRead: boolean
}

export function resolveIoOf(environment: SessionEnvironment, blobs: Pick<BlobStore, 'get'>, inputs: AttachmentInputs, texts: ExtensionTexts): ResolveIO {
  return {
    readFile: (file) => fs.readFile(file).catch(() => null),
    readBlob: (hash) => blobs.get(hash),
    inputs,
    reference: { workdir: environment.workdir, canRead: environment.tools.includes('read') },
    texts,
  }
}

export async function resolveAttachments(messages: readonly HistoryMessage[], io: ResolveIO): Promise<ModelMessage[]> {
  const resolved: ModelMessage[] = []
  for (const message of messages) {
    const content: ModelContentPart[] = []
    for (const part of message.content) content.push(...(await resolvePart(part, io)))
    resolved.push({ ...message, content })
  }
  return resolved
}

async function resolvePart(part: HistoryPart, io: ResolveIO): Promise<readonly ModelContentPart[]> {
  if (part.kind === 'attachment') return resolveAttachment(part.attachment, io)
  if (part.kind === 'image_ref') return [await imageOf(part.ref, io)]
  if (part.kind === 'text_blob') return [{ kind: 'text', text: (await io.readBlob(part.ref.hash)).toString('utf8') }]
  if (part.kind === 'reasoning_blob') {
    const { kind: _blob, ref, ...signed } = part
    return [{ kind: 'reasoning', text: (await io.readBlob(ref.hash)).toString('utf8'), ...signed }]
  }
  if (part.kind === 'tool_result_blob') return [{ kind: 'tool_result', toolUseId: part.toolUseId, content: (await io.readBlob(part.ref.hash)).toString('utf8'), isError: part.isError }]
  return [part]
}

async function imageOf(ref: Ref, io: ResolveIO): Promise<ModelContentPart> {
  return { kind: 'image', mime: ref.mime ?? UNKNOWN_MIME, name: ref.hash, data: (await io.readBlob(ref.hash)).toString('base64') }
}

/**
 * **视频**(2026-12-03):认得出扩展名的视频不发字节、也不发那枚 `binary="true"` 空标签 —— 它是后面的一行文本
 * `[名字](绝对路径)`(markdown 链接)。模型看不了视频的内容,但那一行里有名字与路径,要用工具读(ffmpeg、read)
 * 就有得可读。落在 `kind === null`(mime 记成 `application/octet-stream`)那一支里按扩展名认。
 */
const VIDEO_EXTENSIONS: ReadonlySet<string> = new Set(['mp4', 'mov', 'm4v', 'webm', 'mkv', 'avi'])

function videoLinkOf(attachment: Attachment): string | null {
  const dot = attachment.name.lastIndexOf('.')
  if (dot < 0 || !VIDEO_EXTENSIONS.has(attachment.name.slice(dot + 1).toLowerCase())) return null
  return `[${attachment.name}](${attachment.path})\n`
}

async function resolveAttachment(attachment: Attachment, io: ResolveIO): Promise<readonly ModelContentPart[]> {
  const kind = attachmentKindOf(attachment.mime)
  const referencedPath = kind === 'text' ? referencePathOf(attachment.path, io.reference) : null
  if (referencedPath !== null) return [textPart(`<attachment path="${attributeValue(referencedPath)}" mime="${attributeValue(attachment.mime)}" />\n`)]
  const placeholder = (key: string): ModelContentPart => textPart(`${io.texts.section(SESSION_ATTACHMENT_TEXT_FILE, key, { name: attachment.name })}\n`)
  if (kind === 'image' && !io.inputs.image) return [placeholder('image-unsupported')]
  if (kind === 'document' && !io.inputs.document) return [placeholder('document-unsupported')]
  const bytes = await io.readFile(attachment.path)
  if (bytes === null) return [placeholder('missing')]
  const video = kind === null ? videoLinkOf(attachment) : null
  if (video !== null) return [textPart(video)]
  const body = kind === null ? otherBodyOf(attachment, bytes) : bodyOf(kind, attachment, bytes)
  if (createHash('sha256').update(bytes).digest('hex') === attachment.sha256) return [body]
  return [placeholder('changed'), body]
}

function bodyOf(kind: AttachmentKind, attachment: Attachment, bytes: Buffer): ModelContentPart {
  if (kind === 'image') return { kind: 'image', mime: attachment.mime, name: attachment.name, data: bytes.toString('base64') }
  if (kind === 'document') return { kind: 'document', mime: attachment.mime, name: attachment.name, data: bytes.toString('base64') }
  return textPart(`<attachment name="${attributeValue(attachment.name)}" mime="${attributeValue(attachment.mime)}">\n${bytes.toString('utf8')}\n</attachment>\n`)
}

function otherBodyOf(attachment: Attachment, bytes: Buffer): ModelContentPart {
  const head = bytes.subarray(0, ATTACHMENT_OTHER_TEXT_MAX_BYTES)
  const attributes = `name="${attributeValue(attachment.name)}" path="${attributeValue(attachment.path)}" mime="${attributeValue(attachment.mime)}" bytes="${bytes.length}"`
  if (head.includes(0)) return textPart(`<attachment ${attributes} binary="true" />\n`)
  const truncated = bytes.length > head.length
  const text = truncated ? head.toString('utf8').replace(/\uFFFD+$/u, '') : head.toString('utf8')
  return textPart(`<attachment ${attributes} truncated="${truncated}">\n${text}\n</attachment>\n`)
}

function referencePathOf(file: string, reference: AttachmentReference | null): string | null {
  if (reference === null || !reference.canRead || reference.workdir === null) return null
  const relative = insideWorkdir(reference.workdir, file)
  return relative === null ? null : relative.split(path.sep).join('/')
}

function textPart(text: string): ModelContentPart {
  return { kind: 'text', text }
}

function attributeValue(value: string): string {
  return value.replaceAll('&', '&amp;').replaceAll('"', '&quot;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')
}
