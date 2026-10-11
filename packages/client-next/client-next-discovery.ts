import { promises as fs } from 'node:fs'
import path from 'node:path'

export interface DiscoveryFile {
  readonly port: number
  readonly host: string
  readonly token: string
  readonly pid: number
  readonly startedAt: number
  readonly owner: 'backend-next'
}

export const DISCOVERY_RELATIVE_PATH = path.join('run', 'http.json')

export function discoveryPath(storeRoot: string): string {
  return path.join(storeRoot, DISCOVERY_RELATIVE_PATH)
}

export async function readDiscovery(storeRoot: string): Promise<DiscoveryFile | null> {
  try {
    const parsed = JSON.parse(await fs.readFile(discoveryPath(storeRoot), 'utf8')) as DiscoveryFile
    return parsed.owner === 'backend-next' && typeof parsed.port === 'number' ? parsed : null
  } catch {
    return null
  }
}

export function processAlive(pid: number): boolean {
  try {
    process.kill(pid, 0)
    return true
  } catch {
    return false
  }
}

export async function readLiveDiscovery(storeRoot: string): Promise<DiscoveryFile | null> {
  const found = await readDiscovery(storeRoot)
  return found !== null && processAlive(found.pid) ? found : null
}

export function baseUrlOf(discovery: DiscoveryFile): string {
  return `http://${discovery.host}:${discovery.port}`
}
