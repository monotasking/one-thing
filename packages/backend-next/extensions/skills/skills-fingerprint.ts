import { createHash } from 'node:crypto'
import path from 'node:path'
import type { FileAccess } from '@onething/backend-next/extension'

export const FINGERPRINT_MAX_FILES = 500
export const FINGERPRINT_MAX_BYTES = 20 * 1024 * 1024

const SKIPPED_DIRS: ReadonlySet<string> = new Set(['node_modules', '__pycache__'])

export async function fingerprintOf(files: FileAccess, dir: string): Promise<string | null> {
  const hash = createHash('sha256')
  const waiting = [dir]
  let count = 0
  let bytes = 0
  for (let current = waiting.pop(); current !== undefined; current = waiting.pop()) {
    const entries = await files.list(current)
    if (entries === null) return null
    for (const entry of [...entries].sort((a, b) => (a.name < b.name ? -1 : 1))) {
      const file = path.join(current, entry.name)
      if (entry.kind === 'directory') {
        if (!entry.name.startsWith('.') && !SKIPPED_DIRS.has(entry.name)) waiting.push(file)
        continue
      }
      if ((await files.stat(file))?.kind !== 'file') return null
      const content = await files.readBytes(file, FINGERPRINT_MAX_BYTES - bytes).catch(() => null)
      count += 1
      if (content === null || count > FINGERPRINT_MAX_FILES) return null
      bytes += content.byteLength
      hash.update(JSON.stringify([path.relative(dir, file), content.byteLength])).update(content)
    }
  }
  return hash.digest('hex')
}
