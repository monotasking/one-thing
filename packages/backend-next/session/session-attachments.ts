import { createHash, randomUUID } from 'node:crypto'
import { promises as fs } from 'node:fs'
import path from 'node:path'
import { ContractError } from '@onething/contract/contract-define'
import type { Attachment } from '@onething/contract/shapes'
import type { ModelInfo } from '@onething/backend-next/provider'

export const ATTACHMENT_MAX_BYTES = 32 * 1024 * 1024
export const ATTACHMENT_TEXT_INLINE_MAX_BYTES = 256 * 1024
export const SESSION_FILES_DIR = 'files'
export const ATTACHMENT_OTHER_MIME = 'application/octet-stream'
export const ATTACHMENT_OTHER_TEXT_MAX_BYTES = 16 * 1024

export type AttachmentInput =
  | { readonly path: string }
  | { readonly name: string; readonly mime: string; readonly data: string }

export type AttachmentKind = 'image' | 'document' | 'text'

export type AttachmentInputs = ModelInfo['inputs']

interface MagicRow {
  readonly mime: string
  readonly kind: 'image' | 'document'
  readonly signature: readonly { readonly offset: number; readonly hex: string }[]
}

const MIME_BY_MAGIC: readonly MagicRow[] = [
  { mime: 'image/png', kind: 'image', signature: [{ offset: 0, hex: '89504e470d0a1a0a' }] },
  { mime: 'image/jpeg', kind: 'image', signature: [{ offset: 0, hex: 'ffd8ff' }] },
  { mime: 'image/gif', kind: 'image', signature: [{ offset: 0, hex: '474946383761' }] },
  { mime: 'image/gif', kind: 'image', signature: [{ offset: 0, hex: '474946383961' }] },
  { mime: 'image/webp', kind: 'image', signature: [{ offset: 0, hex: '52494646' }, { offset: 8, hex: '57454250' }] },
  { mime: 'application/pdf', kind: 'document', signature: [{ offset: 0, hex: '255044462d' }] },
]

const TEXT_MIME_BY_EXTENSION: ReadonlyMap<string, string> = new Map([
  ['.txt', 'text/plain'],
  ['.log', 'text/plain'],
  ['.md', 'text/markdown'],
  ['.markdown', 'text/markdown'],
  ['.csv', 'text/csv'],
  ['.tsv', 'text/tab-separated-values'],
  ['.json', 'application/json'],
  ['.jsonl', 'application/x-ndjson'],
  ['.yaml', 'application/yaml'],
  ['.yml', 'application/yaml'],
  ['.toml', 'application/toml'],
  ['.xml', 'application/xml'],
  ['.html', 'text/html'],
  ['.htm', 'text/html'],
  ['.css', 'text/css'],
  ['.scss', 'text/x-scss'],
  ['.js', 'text/javascript'],
  ['.mjs', 'text/javascript'],
  ['.cjs', 'text/javascript'],
  ['.jsx', 'text/javascript'],
  ['.ts', 'text/x-typescript'],
  ['.tsx', 'text/x-typescript'],
  ['.mts', 'text/x-typescript'],
  ['.cts', 'text/x-typescript'],
  ['.vue', 'text/x-vue'],
  ['.svelte', 'text/x-svelte'],
  ['.py', 'text/x-python'],
  ['.rb', 'text/x-ruby'],
  ['.go', 'text/x-go'],
  ['.rs', 'text/x-rust'],
  ['.java', 'text/x-java'],
  ['.kt', 'text/x-kotlin'],
  ['.swift', 'text/x-swift'],
  ['.c', 'text/x-c'],
  ['.h', 'text/x-c'],
  ['.cc', 'text/x-c++'],
  ['.cpp', 'text/x-c++'],
  ['.hpp', 'text/x-c++'],
  ['.cs', 'text/x-csharp'],
  ['.php', 'text/x-php'],
  ['.lua', 'text/x-lua'],
  ['.sh', 'text/x-shellscript'],
  ['.bash', 'text/x-shellscript'],
  ['.zsh', 'text/x-shellscript'],
  ['.sql', 'text/x-sql'],
  ['.ini', 'text/plain'],
  ['.conf', 'text/plain'],
  ['.diff', 'text/x-diff'],
  ['.patch', 'text/x-diff'],
])

const TEXT_MIMES: ReadonlySet<string> = new Set(TEXT_MIME_BY_EXTENSION.values())

export function attachmentKindOf(mime: string): AttachmentKind | null {
  const sniffable = MIME_BY_MAGIC.find((row) => row.mime === mime)
  if (sniffable !== undefined) return sniffable.kind
  if (mime.startsWith('text/') || TEXT_MIMES.has(mime)) return 'text'
  return null
}

export function isTextFileName(name: string): boolean {
  return TEXT_MIME_BY_EXTENSION.has(path.extname(name).toLowerCase())
}

export function attachmentInputsOf(model: ModelInfo | null): AttachmentInputs {
  return model === null ? { image: false, document: false } : model.inputs
}

export function rejectUnsupportedByModel(attachments: readonly Attachment[], inputs: AttachmentInputs, model: string): void {
  for (const attachment of attachments) {
    const kind = attachmentKindOf(attachment.mime)
    const details = { name: attachment.name, mime: attachment.mime, model }
    if (kind === 'image' && !inputs.image) throw new ContractError('ATTACHMENT_UNSUPPORTED_BY_MODEL', `会话当前的模型 ${model} 看不了图片 ${attachment.name}:换一个看得了图片的模型再发`, details)
    if (kind === 'document' && !inputs.document) throw new ContractError('ATTACHMENT_UNSUPPORTED_BY_MODEL', `会话当前的模型 ${model} 看不了 PDF ${attachment.name}:换一个看得了 PDF 的模型再发`, details)
  }
}

function detectMime(bytes: Buffer, name: string, claimed: string | undefined): { readonly mime: string; readonly kind: AttachmentKind } | null {
  const sniffed = MIME_BY_MAGIC.find((row) => row.signature.every((part) => matchesAt(bytes, part.offset, part.hex)))
  if (sniffed !== undefined) return { mime: sniffed.mime, kind: sniffed.kind }
  const byExtension = TEXT_MIME_BY_EXTENSION.get(path.extname(name).toLowerCase())
  if (byExtension !== undefined) return { mime: byExtension, kind: 'text' }
  if (claimed !== undefined && (claimed.startsWith('text/') || TEXT_MIMES.has(claimed))) return { mime: claimed, kind: 'text' }
  return null
}

export async function prepareAttachments(inputs: readonly AttachmentInput[], filesDir: string): Promise<Attachment[]> {
  const checked: { readonly attachment: Attachment; readonly bytesToWrite: Buffer | null }[] = []
  for (const input of inputs) checked.push('path' in input ? await checkPath(input.path) : checkData(input, filesDir))
  for (const item of checked) {
    if (item.bytesToWrite !== null) await writeOnce(item.attachment.path, item.bytesToWrite)
  }
  return checked.map((item) => item.attachment)
}

async function checkPath(file: string): Promise<{ attachment: Attachment; bytesToWrite: null }> {
  const details = { path: file }
  if (!path.isAbsolute(file)) throw new ContractError('ATTACHMENT_PATH_NOT_ABSOLUTE', `附件路径必须是绝对路径:${file}(相对路径与 ~ 不展开,由客户端自己解析)`, details)
  const stat = await fs.stat(file).catch(() => null)
  if (stat === null) throw new ContractError('ATTACHMENT_NOT_FOUND', `附件不存在:${file}`, details)
  if (stat.isDirectory()) throw new ContractError('ATTACHMENT_IS_DIRECTORY', `附件是目录:${file}`, details)
  if (!stat.isFile()) throw new ContractError('ATTACHMENT_TYPE_UNSUPPORTED', `附件不是普通文件:${file}(设备、管道、套接字这类不收)`, details)
  rejectTooLarge(stat.size, file, details)
  const bytes = await fs.readFile(file).catch(() => null)
  if (bytes === null) throw new ContractError('ATTACHMENT_NOT_FOUND', `附件读不了:${file}`, details)
  const name = path.basename(file)
  return { attachment: { path: file, ...inspect(bytes, name, undefined, details) }, bytesToWrite: null }
}

function checkData(input: { readonly name: string; readonly mime: string; readonly data: string }, filesDir: string): { attachment: Attachment; bytesToWrite: Buffer } {
  const name = storedName(input.name)
  const details = { name }
  const bytes = Buffer.from(input.data, 'base64')
  const described = inspect(bytes, name, input.mime, details)
  return { attachment: { path: path.join(filesDir, `${described.sha256.slice(0, 12)}-${name}`), ...described }, bytesToWrite: bytes }
}

function inspect(bytes: Buffer, name: string, claimedMime: string | undefined, details: Readonly<Record<string, string>>): Omit<Attachment, 'path'> {
  rejectTooLarge(bytes.length, name, details)
  const detected = detectMime(bytes, name, claimedMime) ?? { mime: ATTACHMENT_OTHER_MIME, kind: null }
  if (detected.kind === 'text' && bytes.length > ATTACHMENT_TEXT_INLINE_MAX_BYTES) {
    throw new ContractError('ATTACHMENT_TEXT_TOO_LARGE', `文本附件 ${name} 有 ${bytes.length} 字节,超过 256KB:coding 会话把它放进工作目录让模型用 read 读,chat 会话拆小再发`, { ...details, bytes: bytes.length })
  }
  return { name, mime: detected.mime, bytes: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex') }
}

function rejectTooLarge(bytes: number, label: string, details: Readonly<Record<string, string>>): void {
  if (bytes > ATTACHMENT_MAX_BYTES) throw new ContractError('ATTACHMENT_TOO_LARGE', `附件 ${label} 有 ${bytes} 字节,超过 32MB`, { ...details, bytes })
}

function storedName(name: string): string {
  return path.basename(name.replaceAll('\\', '/').replaceAll('\0', '')) || 'attachment'
}

function matchesAt(bytes: Buffer, offset: number, hex: string): boolean {
  const expected = Buffer.from(hex, 'hex')
  return bytes.subarray(offset, offset + expected.length).equals(expected)
}

async function writeOnce(file: string, bytes: Buffer): Promise<void> {
  if (await fs.stat(file).then(() => true, () => false)) return
  await fs.mkdir(path.dirname(file), { recursive: true })
  const temp = `${file}.${randomUUID()}.tmp`
  await fs.writeFile(temp, bytes)
  await fs.rename(temp, file)
}
