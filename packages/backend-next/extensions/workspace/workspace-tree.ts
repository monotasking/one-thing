import path from 'node:path'
import { ContractError } from '@onething/contract/contract-define'
import {
  WORKSPACE_DIR_ENTRIES_MAX, WORKSPACE_FILE_TEXT_DEFAULT_BYTES, WORKSPACE_FILE_TEXT_MAX_BYTES, WORKSPACE_IMAGE_MAX_BYTES, WORKSPACE_TREE_SKIPPED,
  type WorkspaceDirEntry, type WorkspaceDirListing,
} from '@onething/contract/workspace'
import type { DirEntry, FileAccess, FileStat } from '@onething/backend-next/extension'
import { mapConcurrently, type SensitiveCheck } from './workspace-files.js'
import { imageMimeOf, looksBinary, readWhole, textOf, type WorkspaceImageMime } from './workspace-read.js'

const TREE_SKIPPED: ReadonlySet<string> = new Set(WORKSPACE_TREE_SKIPPED)

const ENTRY_CONCURRENCY = 32

export function absolutePathOf(input: string): string {
  if (input.includes('\0') || !path.isAbsolute(input)) throw new ContractError('PATH_NOT_ABSOLUTE', `${input} 不是绝对路径;~ 与相对路径由客户端自己解析后再发`, { path: input })
  return path.resolve(input)
}

const directoriesFirstByName = (a: DirEntry, b: DirEntry): number =>
  Number(b.kind === 'directory') - Number(a.kind === 'directory') || a.name.localeCompare(b.name) || (a.name < b.name ? -1 : a.name > b.name ? 1 : 0)

async function entryOf(files: FileAccess, dir: string, entry: DirEntry): Promise<WorkspaceDirEntry> {
  const file = path.join(dir, entry.name)
  const stat = await files.stat(file)
  return {
    name: entry.name,
    path: file,
    kind: entry.kind,
    linkTarget: entry.kind === 'symlink' ? stat?.kind ?? 'missing' : null,
    bytes: stat?.bytes ?? null,
    modifiedMs: stat?.modifiedMs ?? null,
  }
}

export async function listDir(files: FileAccess, input: string, sensitive: SensitiveCheck, maxEntries = WORKSPACE_DIR_ENTRIES_MAX): Promise<WorkspaceDirListing> {
  const dir = absolutePathOf(input)
  const details = { path: dir }
  const stat = await files.stat(dir)
  const real = stat === null ? null : await files.realpath(dir)
  if (stat === null || real === null) throw new ContractError('DIR_NOT_FOUND', `目录 ${dir} 不存在`, details)
  if (stat.kind !== 'directory') throw new ContractError('NOT_A_DIR', `${dir} 不是目录`, details)
  if (sensitive(real)) throw new ContractError('DIR_SENSITIVE', `目录 ${dir}(解开链接是 ${real})在权限表的敏感区里,文件树不进去列`, details)
  const listed = await files.list(dir)
  if (listed === null) throw new ContractError('DIR_UNREADABLE', `目录 ${dir} 在,但读不出里面有什么(多半是没有权限)`, details)
  const candidates = listed.filter((entry) => !TREE_SKIPPED.has(entry.name) && !sensitive(path.join(real, entry.name)))
  const resolved = await mapConcurrently(candidates, ENTRY_CONCURRENCY, async (entry) => ({ entry, target: entry.kind === 'symlink' ? await files.realpath(path.join(dir, entry.name)) : null }))
  const shown = resolved.filter(({ target }) => target === null || !sensitive(target)).map(({ entry }) => entry).sort(directoriesFirstByName)
  const kept = shown.slice(0, maxEntries)
  return { path: dir, entries: await mapConcurrently(kept, ENTRY_CONCURRENCY, (entry) => entryOf(files, dir, entry)), truncated: shown.length > kept.length }
}

async function regularFileOf(files: FileAccess, file: string): Promise<FileStat> {
  const stat = await files.stat(file)
  if (stat === null) throw new ContractError('FILE_NOT_FOUND', `没有文件 ${file}`, { path: file })
  if (stat.kind !== 'file') throw new ContractError('NOT_A_FILE', `${file} 不是普通文件`, { path: file })
  return stat
}

const unreadable = (file: string): ContractError => new ContractError('FILE_UNREADABLE', `文件 ${file} 在,但打不开(多半是没有权限)`, { path: file })

export interface TreeFileText {
  readonly path: string
  readonly bytes: number
  readonly modifiedMs: number
  readonly binary: boolean
  readonly text: string | null
  readonly truncated: boolean
}

export async function readTreeFile(files: FileAccess, input: string, maxBytes: number | undefined): Promise<TreeFileText> {
  const file = absolutePathOf(input)
  const stat = await regularFileOf(files, file)
  const head = await files.readHead(file, Math.min(maxBytes ?? WORKSPACE_FILE_TEXT_DEFAULT_BYTES, WORKSPACE_FILE_TEXT_MAX_BYTES))
  if (head === null) throw unreadable(file)
  const base = { path: file, bytes: head.totalBytes, modifiedMs: stat.modifiedMs }
  if (looksBinary(head.bytes) || imageMimeOf(head.bytes) !== null) return { ...base, binary: true, text: null, truncated: false }
  return { ...base, binary: false, ...textOf(head) }
}

export async function readTreeImage(files: FileAccess, input: string): Promise<{ path: string; mime: WorkspaceImageMime; bytes: number; modifiedMs: number; data: string }> {
  const file = absolutePathOf(input)
  const stat = await regularFileOf(files, file)
  if (stat.bytes > WORKSPACE_IMAGE_MAX_BYTES) throw new ContractError('TOO_LARGE', `${file} 有 ${stat.bytes} 字节,超过 ${WORKSPACE_IMAGE_MAX_BYTES / 1024 / 1024}MB`, { path: file, bytes: stat.bytes })
  const bytes = await readWhole(files, file, file, () => unreadable(file))
  const mime = imageMimeOf(bytes)
  if (mime === null) throw new ContractError('NOT_AN_IMAGE', `${file} 不是 png / jpeg / gif / webp 图片`, { path: file })
  return { path: file, mime, bytes: bytes.length, modifiedMs: stat.modifiedMs, data: bytes.toString('base64') }
}

export async function statPath(files: FileAccess, input: string): Promise<{ path: string; kind: FileStat['kind']; bytes: number; modifiedMs: number }> {
  const target = absolutePathOf(input)
  const stat = await files.stat(target)
  if (stat === null) throw new ContractError('PATH_NOT_FOUND', `${target} 那里没有东西`, { path: target })
  return { path: target, kind: stat.kind, bytes: stat.bytes, modifiedMs: stat.modifiedMs }
}

function validName(name: string): string {
  if (name === '' || name === '.' || name === '..' || name.includes('/') || name.includes(path.sep) || name.includes('\0')) {
    throw new ContractError('INVALID_NAME', `新名字 ${JSON.stringify(name)} 不行:不能是空的、不能带 / 或 \\0、不能是 . 或 ..`, { name })
  }
  return name
}

export async function renameInPlace(files: FileAccess, input: string, newName: string, sensitive: SensitiveCheck): Promise<{ path: string }> {
  const from = absolutePathOf(input)
  const name = validName(newName)
  const parent = path.dirname(from)
  const to = path.join(parent, name)
  const realParent = await files.realpath(parent)
  if (realParent === null) throw new ContractError('PATH_NOT_FOUND', `${from} 那里没有东西`, { path: from })
  const touched = [path.join(realParent, path.basename(from)), await files.realpath(from), path.join(realParent, name)]
  if (touched.some((real) => real !== null && sensitive(real))) throw new ContractError('PATH_SENSITIVE', `${from} 改叫 ${name}:源或目标在权限表的敏感区里,不改`, { path: from, name })
  const outcome = await files.rename(from, to)
  if (outcome.result === 'source-missing') throw new ContractError('PATH_NOT_FOUND', `${from} 那里没有东西`, { path: from })
  if (outcome.result === 'target-exists') throw new ContractError('TARGET_EXISTS', `${parent} 里已经有 ${name} 了,不覆盖`, { path: to })
  if (outcome.result === 'failed') throw new ContractError('RENAME_FAILED', `${from} 改不了名:${outcome.reason}`, { path: from, name })
  return { path: to }
}
