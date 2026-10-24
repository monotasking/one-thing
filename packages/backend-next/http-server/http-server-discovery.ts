import { promises as fs } from 'node:fs'
import path from 'node:path'
import type { BackendDiscovery } from '@onething/contract/backend'
import type { Storage } from '@onething/backend-next/storage'

export function discoveryFile(storage: Storage): string {
  return storage.pathOf('run', 'http.json')
}

export async function writeDiscovery(storage: Storage, record: BackendDiscovery): Promise<void> {
  const file = discoveryFile(storage)
  await fs.mkdir(path.dirname(file), { recursive: true })
  await storage.writeAtomic(file, `${JSON.stringify(record, null, 2)}\n`)
  await fs.chmod(file, 0o600)
}

export async function removeDiscoveryIfMine(storage: Storage, pid: number): Promise<void> {
  const file = discoveryFile(storage)
  const current = await storage.readJson<BackendDiscovery>(file)
  if (current !== null && current.pid === pid) await fs.rm(file, { force: true })
}
