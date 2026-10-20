import { realpath } from 'node:fs'
import path from 'node:path'
import { promisify } from 'node:util'

const realpathOnDisk = promisify(realpath.native)

export async function canonicalPath(absolute: string): Promise<string> {
  const missing: string[] = []
  let existing = absolute
  for (;;) {
    try {
      return path.join(await realpathOnDisk(existing), ...missing.reverse())
    } catch {
      const parent = path.dirname(existing)
      if (parent === existing) return absolute
      missing.push(path.basename(existing))
      existing = parent
    }
  }
}
