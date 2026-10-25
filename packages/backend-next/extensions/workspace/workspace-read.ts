import { createHash } from 'node:crypto'
import path from 'node:path'
import { ContractError } from '@onething/contract/contract-define'
import type { Attachment } from '@onething/contract/shapes'
import { WORKSPACE_BINARY_SNIFF_BYTES, WORKSPACE_IMAGE_MAX_BYTES, WORKSPACE_TEXT_MAX_BYTES } from '@onething/contract/workspace'
import type { FileAccess, FileHead } from '@onething/backend-next/extension'
import { isInside, workdirRoot } from './workspace-files.js'

export type WorkspaceImageMime = 'image/png' | 'image/jpeg' | 'image/gif' | 'image/webp'

const IMAGE_SIGNATURES: ReadonlyArray<{ readonly mime: WorkspaceImageMime; readonly parts: ReadonlyArray<{ readonly offset: number; readonly hex: string }> }> = [
  { mime: 'image/png', parts: [{ offset: 0, hex: '89504e470d0a1a0a' }] },
  { mime: 'image/jpeg', parts: [{ offset: 0, hex: 'ffd8ff' }] },
  { mime: 'image/gif', parts: [{ offset: 0, hex: '474946383761' }] },
  { mime: 'image/gif', parts: [{ offset: 0, hex: '474946383961' }] },
  { mime: 'image/webp', parts: [{ offset: 0, hex: '52494646' }, { offset: 8, hex: '57454250' }] },
]

export function imageMimeOf(bytes: Buffer): WorkspaceImageMime | null {
  const row = IMAGE_SIGNATURES.find((signature) => signature.parts.every((part) => bytes.subarray(part.offset, part.offset + part.hex.length / 2).equals(Buffer.from(part.hex, 'hex'))))
  return row?.mime ?? null
}

export const looksBinary = (bytes: Buffer): boolean => bytes.subarray(0, WORKSPACE_BINARY_SNIFF_BYTES).includes(0)

export interface ResolvedFile {
  readonly absolute: string
  readonly path: string
  readonly bytes: number
}

export async function resolveInWorkdir(files: FileAccess, workdir: string, requested: string): Promise<ResolvedFile> {
  const details = { path: requested }
  const lexical = path.resolve(workdir, requested)
  if (requested.includes('\0') || !isInside(path.resolve(workdir), lexical)) throw new ContractError('OUTSIDE_WORKDIR', `${requested} 不在工作目录里`, details)
  const root = await workdirRoot(files, workdir)
  const real = await files.realpath(lexical)
  if (real === null) throw new ContractError('FILE_NOT_FOUND', `工作目录里没有 ${requested}`, details)
  if (!isInside(root, real)) throw new ContractError('OUTSIDE_WORKDIR', `${requested} 解开符号链接后在工作目录外面`, details)
  const stat = await files.stat(real)
  if (stat === null) throw new ContractError('FILE_NOT_FOUND', `工作目录里没有 ${requested}`, details)
  if (stat.kind !== 'file') throw new ContractError('NOT_A_FILE', `${requested} 不是普通文件`, details)
  return { absolute: real, path: path.relative(path.resolve(workdir), lexical).split(path.sep).join('/'), bytes: stat.bytes }
}

export function textOf(head: FileHead): { readonly text: string; readonly truncated: boolean } {
  const truncated = head.totalBytes > head.bytes.length
  const text = head.bytes.toString('utf8')
  return { text: truncated ? text.replace(/�+$/, '') : text, truncated }
}

export async function readWorkspaceText(files: FileAccess, workdir: string, requested: string): Promise<{ path: string; bytes: number; text: string; truncated: boolean }> {
  const file = await resolveInWorkdir(files, workdir, requested)
  const head = await files.readHead(file.absolute, WORKSPACE_TEXT_MAX_BYTES)
  if (head === null) throw new ContractError('FILE_NOT_FOUND', `工作目录里没有 ${requested}`, { path: requested })
  if (looksBinary(head.bytes) || imageMimeOf(head.bytes) !== null) throw new ContractError('NOT_TEXT', `${file.path} 是二进制文件(${head.totalBytes} 字节)`, { path: file.path, bytes: head.totalBytes })
  return { path: file.path, bytes: head.totalBytes, ...textOf(head) }
}

export async function readWhole(files: FileAccess, absolute: string, label: string, gone: () => ContractError): Promise<Buffer> {
  const head = await files.readHead(absolute, WORKSPACE_IMAGE_MAX_BYTES)
  if (head === null) throw gone()
  if (head.totalBytes > WORKSPACE_IMAGE_MAX_BYTES) throw new ContractError('TOO_LARGE', `${label} 有 ${head.totalBytes} 字节,超过 ${WORKSPACE_IMAGE_MAX_BYTES / 1024 / 1024}MB`, { bytes: head.totalBytes })
  return head.bytes
}

export async function readWorkspaceImage(files: FileAccess, workdir: string, requested: string): Promise<{ path: string; mime: WorkspaceImageMime; bytes: number; data: string }> {
  const file = await resolveInWorkdir(files, workdir, requested)
  if (file.bytes > WORKSPACE_IMAGE_MAX_BYTES) throw new ContractError('TOO_LARGE', `${file.path} 有 ${file.bytes} 字节,超过 ${WORKSPACE_IMAGE_MAX_BYTES / 1024 / 1024}MB`, { path: file.path, bytes: file.bytes })
  const bytes = await readWhole(files, file.absolute, file.path, () => new ContractError('FILE_NOT_FOUND', `工作目录里没有 ${requested}`, { path: requested }))
  const mime = imageMimeOf(bytes)
  if (mime === null) throw new ContractError('NOT_AN_IMAGE', `${file.path} 不是 png / jpeg / gif / webp 图片`, { path: file.path })
  return { path: file.path, mime, bytes: bytes.length, data: bytes.toString('base64') }
}

export type AttachmentPreviewKind = 'text' | 'image' | 'document'

export function attachmentPreviewKindOf(mime: string): AttachmentPreviewKind {
  if (IMAGE_SIGNATURES.some((signature) => signature.mime === mime)) return 'image'
  if (mime === 'application/pdf') return 'document'
  return 'text'
}

export interface AttachmentPreview {
  readonly name: string
  readonly mime: string
  readonly bytes: number
  readonly kind: AttachmentPreviewKind
  readonly text: string | null
  readonly data: string | null
  readonly truncated: boolean
  readonly changed: boolean
}

export async function readAttachment(files: FileAccess, attachment: Attachment): Promise<AttachmentPreview> {
  const kind = attachmentPreviewKindOf(attachment.mime)
  const gone = (): ContractError => new ContractError('ATTACHMENT_FILE_GONE', `附件 ${attachment.name} 记着的文件不在了:${attachment.path}`, { path: attachment.path })
  const base = { name: attachment.name, mime: attachment.mime, kind }
  if (kind === 'text') {
    const head = await files.readHead(attachment.path, WORKSPACE_TEXT_MAX_BYTES)
    if (head === null) throw gone()
    const { text, truncated } = textOf(head)
    return { ...base, bytes: head.totalBytes, text, data: null, truncated, changed: truncated || changedSince(attachment, head.bytes) }
  }
  const bytes = await readWhole(files, attachment.path, attachment.name, gone)
  return { ...base, bytes: bytes.length, text: null, data: bytes.toString('base64'), truncated: false, changed: changedSince(attachment, bytes) }
}

function changedSince(attachment: Attachment, bytes: Buffer): boolean {
  return bytes.length !== attachment.bytes || createHash('sha256').update(bytes).digest('hex') !== attachment.sha256
}
