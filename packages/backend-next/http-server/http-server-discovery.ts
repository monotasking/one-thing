import { promises as fs } from 'node:fs'
import path from 'node:path'
import type { Storage } from '@onething/backend-next/storage'

export interface DiscoveryRecord {
  readonly port: number
  readonly host: string
  readonly token: string
  readonly pid: number
  readonly startedAt: number
  readonly owner: 'backend-next'
}

export function discoveryFile(storage: Storage): string {
  return storage.pathOf('run', 'http.json')
}

export async function writeDiscovery(storage: Storage, record: DiscoveryRecord): Promise<void> {
  const file = discoveryFile(storage)
  await fs.mkdir(path.dirname(file), { recursive: true })
  await storage.writeAtomic(file, `${JSON.stringify(record, null, 2)}\n`)
  await fs.chmod(file, 0o600)
}

export async function removeDiscoveryIfMine(storage: Storage, pid: number): Promise<void> {
  const file = discoveryFile(storage)
  const current = await storage.readJson<DiscoveryRecord>(file)
  if (current !== null && current.pid === pid) await fs.rm(file, { force: true })
}
