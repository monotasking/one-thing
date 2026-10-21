import { promises as fs } from 'node:fs'
import path from 'node:path'
import { TOOL_RESULT_INLINE_LIMIT_BYTES } from '../toolkit-runner.js'

export const BASH_KEPT_OUTPUTS = 50

export const BASH_HEAD_BYTES = 8 * 1024

export const BACKGROUND_LOG_PREFIX = 'bg-'

export async function saveFullOutput(dir: string, callId: string, text: string): Promise<string> {
  await fs.mkdir(dir, { recursive: true, mode: 0o700 })
  const safe = callId.replace(/[^A-Za-z0-9._-]/g, '_')
  const name = `${safe.startsWith(BACKGROUND_LOG_PREFIX) ? `call-${safe}` : safe}.log`
  const file = path.join(dir, name)
  await fs.writeFile(file, text, { mode: 0o600 })
  await pruneOutputs(dir, name)
  return file
}

async function pruneOutputs(dir: string, keep: string): Promise<void> {
  const names = (await fs.readdir(dir)).filter((name) => name.endsWith('.log') && !name.startsWith(BACKGROUND_LOG_PREFIX) && name !== keep)
  const dated = await Promise.all(names.map(async (name) => ({ name, mtime: (await fs.stat(path.join(dir, name)).catch(() => null))?.mtimeMs ?? 0 })))
  const stale = dated.sort((a, b) => b.mtime - a.mtime).slice(BASH_KEPT_OUTPUTS - 1)
  await Promise.all(stale.map(({ name }) => fs.rm(path.join(dir, name), { force: true })))
}

export function textForModel(full: string, savedAt: string): string {
  const bytes = Buffer.from(full, 'utf8')
  if (bytes.length <= TOOL_RESULT_INLINE_LIMIT_BYTES) return full
  const reserved = Buffer.byteLength(omittedLine(bytes.length, savedAt), 'utf8') + 2
  const head = bytes.subarray(0, BASH_HEAD_BYTES).toString('utf8').replace(/�+$/, '')
  const tail = bytes.subarray(bytes.length - (TOOL_RESULT_INLINE_LIMIT_BYTES - BASH_HEAD_BYTES - reserved)).toString('utf8').replace(/^�+/, '')
  const omitted = bytes.length - Buffer.byteLength(head, 'utf8') - Buffer.byteLength(tail, 'utf8')
  return `${head}\n${omittedLine(omitted, savedAt)}\n${tail}`
}

function omittedLine(bytes: number, savedAt: string): string {
  return `[中间省略 ${bytes} 字节,完整输出在 ${savedAt}]`
}
