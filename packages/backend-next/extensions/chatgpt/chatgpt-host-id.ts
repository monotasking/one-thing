import { randomUUID } from 'node:crypto'
import type { ExtensionStorageSpace } from '@onething/backend-next/extension'

export const CHATGPT_HOST_ID_FILE = 'host-id.json'
const HOST_ID_PATTERN = /^urn:uuid:[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i

interface StoredHostId {
  readonly hostId?: unknown
}

export async function chatGPTHostId(storage: ExtensionStorageSpace): Promise<string> {
  const stored = await storage.readJson<StoredHostId>('truth', CHATGPT_HOST_ID_FILE)
  if (stored === null) {
    const hostId = `urn:uuid:${randomUUID()}`
    await storage.writeJson('truth', CHATGPT_HOST_ID_FILE, { hostId })
    return hostId
  }
  if (typeof stored.hostId !== 'string' || !HOST_ID_PATTERN.test(stored.hostId)) {
    throw new Error(`${CHATGPT_HOST_ID_FILE} 里的主机标识不是 urn:uuid:<v4>;删掉这个文件会生成一个新的(ChatGPT 那边会把这台机器当成新主机)`)
  }
  return stored.hostId
}
