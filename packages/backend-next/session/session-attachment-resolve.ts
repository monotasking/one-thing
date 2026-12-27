import { createHash } from 'node:crypto'
import { promises as fs } from 'node:fs'
import path from 'node:path'
import type { ToolMedia } from '@onething/contract/session-records'
import type { Attachment } from '@onething/contract/shapes'
import type { HistoryMessage, HistoryPart, ModelContentPart, ModelMedia, ModelMessage, SessionTask } from '@onething/contract/stages'
import { documentTokensOfBytes } from '@onething/contract/token-count'
import type { ExtensionTexts } from '@onething/backend-next/extension'
import type { ModelInfo } from '@onething/backend-next/provider'
import type { BlobStore } from '@onething/backend-next/storage'
import { insideWorkdir } from '@onething/backend-next/toolkit'
import { ATTACHMENT_OTHER_TEXT_MAX_BYTES, attachmentInputsOf, attachmentKindOf, type AttachmentInputs, type AttachmentKind } from './session-attachments.js'
import { TOOL_IMAGES_LIMIT_MB, toolImagesWithinLimits, type ToolImagesSent } from './session-tool-images.js'

const UNKNOWN_MIME = 'application/octet-stream'
const TOOL_DOCUMENTS_LIMIT_BYTES = 10 * 1024 * 1024
const TOOL_DOCUMENTS_LIMIT_PAGES = 100
const TOOL_DOCUMENTS_WINDOW_SHARE = 0.5
const TOKENS_PER_PAGE = 2_000

export const SESSION_ATTACHMENT_TEXT_FILE = 'session/session-attachment-resolve.md'

const UNSEEN_SECTIONS: Readonly<Record<ModelMedia['kind'], { readonly over: string; readonly unsupported: string }>> = {
  image: { over: 'tool-image-over', unsupported: 'tool-image-unsupported' },
  document: { over: 'tool-document-over', unsupported: 'tool-document-unsupported' },
}

export interface ResolveIO {
  readFile(path: string): Promise<Buffer | null>
  readBlob(hash: string): Promise<Buffer>
  readonly inputs: AttachmentInputs
  readonly contextWindow: number
  readonly maxImages: number
  readonly reference: AttachmentReference | null
  readonly texts: ExtensionTexts
}

export interface AttachmentReference {
  readonly workdir: string | null
  readonly canRead: boolean
}

export function resolveIoOf(task: SessionTask, blobs: Pick<BlobStore, 'get'>, model: ModelInfo | null, texts: ExtensionTexts): ResolveIO {
  return {
    readFile: (file) => fs.readFile(file).catch(() => null),
    readBlob: (hash) => blobs.get(hash),
    inputs: attachmentInputsOf(model),
    contextWindow: model?.contextWindow ?? 0,
    maxImages: model?.maxImages ?? Number.POSITIVE_INFINITY,
    reference: { workdir: task.settings.workdir, canRead: task.settings.tools.includes('read') },
    texts,
  }
}

type ToolResultPart = Extract<HistoryPart, { readonly kind: 'tool_result' | 'tool_result_blob' }>

interface ShownMedia {
  readonly images: ToolImagesSent
  readonly documents: ReadonlySet<ToolMedia>
}

export async function resolveAttachments(messages: readonly HistoryMessage[], io: ResolveIO): Promise<ModelMessage[]> {
  const said = new Map<HistoryPart, readonly ModelContentPart[]>()
  for (const { content } of messages) {
    for (const part of content) if (!isToolResult(part)) said.set(part, await resolvePart(part, io))
  }
  const shown = await shownMediaOf(messages, [...said.values()].flat().flatMap((part) => (part.kind === 'image' ? [part] : [])), io)
  const resolved: ModelMessage[] = []
  for (const message of messages) {
    const content: ModelContentPart[] = []
    for (const part of message.content) content.push(...(isToolResult(part) ? [await toolResultOf(part, io, shown)] : said.get(part) ?? []))
    resolved.push({ ...message, content })
  }
  return resolved
}

function isToolResult(part: HistoryPart): part is ToolResultPart {
  return part.kind === 'tool_result' || part.kind === 'tool_result_blob'
}

async function shownMediaOf(messages: readonly HistoryMessage[], attached: readonly ModelMedia[], io: ResolveIO): Promise<ShownMedia> {
  const { answered, unanswered } = toolMediaIn(messages)
  const ofKind = (given: readonly ToolMedia[], kind: ModelMedia['kind']): readonly ToolMedia[] => (io.inputs[kind] ? given.filter((media) => kindOf(media) === kind) : [])
  return {
    images: await toolImagesWithinLimits({
      answered: ofKind(answered, 'image'), unanswered: ofKind(unanswered, 'image'), attached,
      maxImages: io.maxImages, contextWindow: io.contextWindow, load: (media) => mediaOf(media, io),
    }),
    documents: new Set(documentsWithinLimit(ofKind([...answered, ...unanswered], 'document'), io.contextWindow)),
  }
}

function toolMediaIn(messages: readonly HistoryMessage[]): { readonly answered: readonly ToolMedia[]; readonly unanswered: readonly ToolMedia[] } {
  const answered: ToolMedia[] = []
  let unanswered: ToolMedia[] = []
  for (const { role, content } of messages) {
    for (const part of content) {
      if (isToolResult(part)) unanswered.push(...(part.media ?? []))
      else if (role === 'assistant') {
        answered.push(...unanswered)
        unanswered = []
      }
    }
  }
  return { answered, unanswered }
}

function kindOf({ ref }: ToolMedia): ModelMedia['kind'] {
  return attachmentKindOf(ref.mime ?? UNKNOWN_MIME) === 'document' ? 'document' : 'image'
}

function documentsWithinLimit(given: readonly ToolMedia[], contextWindow: number): readonly ToolMedia[] {
  const kept: ToolMedia[] = []
  let left = { bytes: TOOL_DOCUMENTS_LIMIT_BYTES, pages: TOOL_DOCUMENTS_LIMIT_PAGES, tokens: contextWindow * TOOL_DOCUMENTS_WINDOW_SHARE }
  for (const document of [...given].reverse()) {
    const { ref: { bytes }, pages = 1 } = document
    left = { bytes: left.bytes - bytes, pages: left.pages - pages, tokens: left.tokens - Math.max(documentTokensOfBytes(bytes), pages * TOKENS_PER_PAGE) }
    if (Math.min(left.bytes, left.pages, left.tokens) < 0) break
    kept.push(document)
  }
  return kept
}

async function resolvePart(part: Exclude<HistoryPart, ToolResultPart>, io: ResolveIO): Promise<readonly ModelContentPart[]> {
  if (part.kind === 'attachment') return resolveAttachment(part.attachment, io)
  if (part.kind === 'image_ref') return [await mediaOf({ name: part.ref.hash, ref: part.ref }, io)]
  if (part.kind === 'text_blob') return [{ kind: 'text', text: (await io.readBlob(part.ref.hash)).toString('utf8') }]
  if (part.kind === 'reasoning_blob') {
    const { kind: _blob, ref, ...signed } = part
    return [{ kind: 'reasoning', text: (await io.readBlob(ref.hash)).toString('utf8'), ...signed }]
  }
  return [part]
}

async function mediaOf(media: ToolMedia, io: ResolveIO): Promise<ModelMedia> {
  const { name, ref } = media
  return { kind: kindOf(media), mime: ref.mime ?? UNKNOWN_MIME, name, data: (await io.readBlob(ref.hash)).toString('base64') }
}

async function toolResultOf(part: ToolResultPart, io: ResolveIO, { images, documents }: ShownMedia): Promise<ModelContentPart> {
  const { toolUseId, isError, media = [] } = part
  const content = part.kind === 'tool_result' ? part.content : (await io.readBlob(part.ref.hash)).toString('utf8')
  const shown: ModelMedia[] = []
  const unseen: string[] = []
  for (const one of media) {
    const kind = kindOf(one)
    const sent = images.shown.get(one) ?? (documents.has(one) ? await mediaOf(one, io) : null)
    if (sent !== null) shown.push(sent)
    else unseen.push(io.texts.section(SESSION_ATTACHMENT_TEXT_FILE, UNSEEN_SECTIONS[kind][io.inputs[kind] ? 'over' : 'unsupported'], kind === 'image' && io.inputs.image ? { name: one.name, limit: images.limit, megabytes: TOOL_IMAGES_LIMIT_MB } : { name: one.name }))
  }
  return { kind: 'tool_result', toolUseId, content: [content, ...unseen].join('\n'), isError, ...(shown.length === 0 ? {} : { media: shown }) }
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
