import { createHash } from 'node:crypto'
import { promises as fs } from 'node:fs'
import path from 'node:path'
import type { Attachment, Ref } from '@onething/contract/shapes'
import type { HistoryMessage, HistoryPart, ModelContentPart, ModelMessage, SessionEnvironment } from '@onething/contract/stages'
import type { BlobStore } from '@onething/backend-next/storage'
import { insideWorkdir } from '@onething/backend-next/toolkit'
import { attachmentKindOf, type AttachmentInputs, type AttachmentKind } from './session-attachments.js'

const UNKNOWN_MIME = 'application/octet-stream'

export interface ResolveIO {
  readFile(path: string): Promise<Buffer | null>
  readBlob(hash: string): Promise<Buffer>
  readonly inputs: AttachmentInputs
  readonly reference: AttachmentReference | null
}

export interface AttachmentReference {
  readonly workdir: string | null
  readonly canRead: boolean
}

export function resolveIoOf(environment: SessionEnvironment, blobs: BlobStore, inputs: AttachmentInputs): ResolveIO {
  return {
    readFile: (file) => fs.readFile(file).catch(() => null),
    readBlob: (hash) => blobs.get(hash),
    inputs,
    reference: { workdir: environment.workdir, canRead: environment.tools.includes('read') },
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

async function resolveAttachment(attachment: Attachment, io: ResolveIO): Promise<readonly ModelContentPart[]> {
  const kind = attachmentKindOf(attachment.mime)
  const referencedPath = kind === 'text' ? referencePathOf(attachment.path, io.reference) : null
  if (referencedPath !== null) return [textPart(`<attachment path="${attributeValue(referencedPath)}" mime="${attributeValue(attachment.mime)}" />\n`)]
  if (kind === 'image' && !io.inputs.image) return [textPart(`[图片 ${attachment.name},这个模型看不了]\n`)]
  if (kind === null || (kind === 'document' && !io.inputs.document)) return [textPart(`[文件 ${attachment.name},这个模型看不了]\n`)]
  const bytes = await io.readFile(attachment.path)
  if (bytes === null) return [textPart(`[附件 ${attachment.name} 已不存在]\n`)]
  const body = bodyOf(kind, attachment, bytes)
  if (createHash('sha256').update(bytes).digest('hex') === attachment.sha256) return [body]
  return [textPart(`[附件 ${attachment.name} 在发送后被改过,以下是当前内容]\n`), body]
}

function bodyOf(kind: AttachmentKind, attachment: Attachment, bytes: Buffer): ModelContentPart {
  if (kind === 'image') return { kind: 'image', mime: attachment.mime, name: attachment.name, data: bytes.toString('base64') }
  if (kind === 'document') return { kind: 'document', mime: attachment.mime, name: attachment.name, data: bytes.toString('base64') }
  return textPart(`<attachment name="${attributeValue(attachment.name)}" mime="${attributeValue(attachment.mime)}">\n${bytes.toString('utf8')}\n</attachment>\n`)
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
