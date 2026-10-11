import { Client, Transport, baseUrlOf, readLiveDiscovery, type DiscoveryFile } from '@onething/client-next/client-next'
import { CliExit, EXIT_NO_BACKEND } from './cli-next-output.js'

export interface Connection {
  readonly client: Client
  readonly discovery: DiscoveryFile
}

export async function connect(storeRoot: string): Promise<Connection> {
  const discovery = await readLiveDiscovery(storeRoot)
  if (discovery === null) throw new CliExit(EXIT_NO_BACKEND, { error: { code: 'NO_BACKEND', message: `这个 store 没有活着的后端:${storeRoot}(onething-next backend start 拉起一台)` } })
  return { client: new Client(new Transport({ baseUrl: baseUrlOf(discovery), token: discovery.token })), discovery }
}
