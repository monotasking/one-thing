import path from 'node:path'
import type { FileAccess } from '@onething/backend-next/extension'

export interface GitRepo {
  readonly root: string
  readonly gitDir: string
  readonly commonDir: string
}

export const GIT_INDEX_MAX_BYTES = 256 * 1024 * 1024

const OID_BYTES = 20
const STAT_BYTES = 40
const GITLINK_MODE = 0o160000
const MODE_TYPE_MASK = 0o170000

export async function findGitRepo(files: FileAccess, start: string): Promise<GitRepo | null> {
  for (let dir = start; ; dir = path.dirname(dir)) {
    const marker = path.join(dir, '.git')
    const stat = await files.stat(marker)
    if (stat?.kind === 'directory') return { root: dir, gitDir: marker, commonDir: marker }
    if (stat?.kind === 'file') {
      const pointer = /^gitdir:\s*(.+?)\s*$/m.exec((await files.readText(marker)) ?? '')
      if (pointer !== null) {
        const gitDir = path.resolve(dir, pointer[1])
        const common = (await files.readText(path.join(gitDir, 'commondir')))?.trim()
        return { root: dir, gitDir, commonDir: common === undefined || common === '' ? gitDir : path.resolve(gitDir, common) }
      }
    }
    if (path.dirname(dir) === dir) return null
  }
}

function readVarint(index: Buffer, at: number): { readonly value: number; readonly next: number } | null {
  let cursor = at
  if (cursor >= index.length) return null
  let byte = index[cursor++]
  let value = byte & 0x7f
  while ((byte & 0x80) !== 0) {
    if (cursor >= index.length) return null
    byte = index[cursor++]
    value = ((value + 1) * 128) + (byte & 0x7f)
  }
  return { value, next: cursor }
}

export function parseGitIndex(index: Buffer): string[] | null {
  if (index.length < 12 || index.toString('latin1', 0, 4) !== 'DIRC') return null
  const version = index.readUInt32BE(4)
  if (version < 2 || version > 4) return null
  const count = index.readUInt32BE(8)
  const tracked: string[] = []
  let offset = 12
  let previous: Buffer = Buffer.alloc(0)
  for (let entry = 0; entry < count; entry++) {
    const flagsAt = offset + STAT_BYTES + OID_BYTES
    if (flagsAt + 2 > index.length) return null
    const mode = index.readUInt32BE(offset + 24)
    const flags = index.readUInt16BE(flagsAt)
    let cursor = flagsAt + 2
    let skipWorktree = false
    if ((flags & 0x4000) !== 0) {
      if (version < 3 || cursor + 2 > index.length) return null
      skipWorktree = (index.readUInt16BE(cursor) & 0x4000) !== 0
      cursor += 2
    }
    let name: Buffer
    if (version === 4) {
      const strip = readVarint(index, cursor)
      if (strip === null || strip.value > previous.length) return null
      const end = index.indexOf(0, strip.next)
      if (end < 0) return null
      name = Buffer.concat([previous.subarray(0, previous.length - strip.value), index.subarray(strip.next, end)])
      offset = end + 1
    } else {
      const end = index.indexOf(0, cursor)
      if (end < 0) return null
      name = index.subarray(cursor, end)
      offset += ((end - offset) + 8) & ~7
    }
    previous = name
    const stage = (flags >> 12) & 0x3
    if (stage === 0 && !skipWorktree && (mode & MODE_TYPE_MASK) !== GITLINK_MODE) tracked.push(name.toString('utf8'))
  }
  return tracked
}

export async function trackedPaths(files: FileAccess, repo: GitRepo): Promise<string[] | null> {
  const index = await files.readBytes(path.join(repo.gitDir, 'index'), GIT_INDEX_MAX_BYTES).catch(() => null)
  return index === null ? null : parseGitIndex(index)
}
