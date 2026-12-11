import { Client, type ContractClient } from '@onething/client-next/client-next-client'
import { Transport } from '@onething/client-next/client-next-transport'
import { backendContract } from '@onething/contract/backend'
import type { Contract } from '@onething/contract/contract-define'
import { onBackendHostStateChange, readBackendHostState } from '../../platform/host'


export interface NextAddress {
  readonly baseUrl: string
  readonly token?: string
}

export type NextAddressFeed = (listener: (address: NextAddress) => void) => () => void

export const hostAddressFeed: NextAddressFeed = (listener) => {
  let live = true
  const off = onBackendHostStateChange((state) => {
    if (state.connection) listener(state.connection)
  })
  void readBackendHostState()
    .then((state) => {
      if (live && state?.connection) listener(state.connection)
    })
    .catch(() => undefined)
  return () => {
    live = false
    off()
  }
}

export interface NextConnection {
  readonly baseUrl: string
  readonly token: string
  readonly transport: Transport
  readonly client: Client
}

const holder: {
  current?: NextConnection
  waiters: Array<(connection: NextConnection) => void>
  changes: Set<(connection: NextConnection) => void>
  unfollow?: () => void
  fetch?: typeof fetch
} = {
  current: import.meta.hot?.data?.nextConnection as NextConnection | undefined,
  waiters: [],
  changes: new Set(),
}

const browserFetch: typeof fetch = (input, init) => globalThis.fetch(input, init)

export function connectNext(options: { baseUrl: string; token?: string; fetch?: typeof fetch; follow?: NextAddressFeed | null }): NextConnection {
  holder.fetch = options.fetch ?? browserFetch
  const connection = install({ baseUrl: options.baseUrl, ...(options.token ? { token: options.token } : {}) })
  const waiters = holder.waiters.splice(0)
  for (const wake of waiters) wake(connection)
  holder.unfollow?.()
  holder.unfollow = undefined
  const follow = options.follow === undefined ? hostAddressFeed : options.follow
  if (follow) holder.unfollow = follow(moveTo)
  return connection
}

function install(address: NextAddress): NextConnection {
  const transport = new Transport({ baseUrl: address.baseUrl, token: address.token ?? '', fetch: holder.fetch ?? browserFetch })
  const connection: NextConnection = { baseUrl: address.baseUrl, token: address.token ?? '', transport, client: new Client(transport) }
  holder.current = connection
  return connection
}

function moveTo(address: NextAddress): void {
  const current = holder.current
  if (!current || (current.baseUrl === address.baseUrl && current.token === (address.token ?? ''))) return
  const next = install(address)
  for (const listener of [...holder.changes]) {
    try {
      listener(next)
    } catch {
    }
  }
}

export function onNextConnectionChange(listener: (connection: NextConnection) => void): () => void {
  holder.changes.add(listener)
  return () => void holder.changes.delete(listener)
}

export function whenNextConnected(): Promise<NextConnection> {
  if (holder.current) return Promise.resolve(holder.current)
  return new Promise((resolve) => holder.waiters.push(resolve))
}

export async function nextApi<C extends Contract>(contract: C): Promise<ContractClient<C>> {
  const connection = await whenNextConnected()
  return connection.client.of(contract)
}

export async function probeNextBackend(): Promise<readonly string[]> {
  const backend = await nextApi(backendContract)
  const status = await backend.queries.status({})
  return status.contracts
}

export function resetNextConnection(): void {
  holder.unfollow?.()
  holder.unfollow = undefined
  holder.current = undefined
  holder.fetch = undefined
  holder.waiters.length = 0
  holder.changes.clear()
}

if (holder.current && import.meta.hot?.data?.nextFollowing === true) holder.unfollow = hostAddressFeed(moveTo)

if (import.meta.hot) {
  import.meta.hot.dispose((data: { nextConnection?: NextConnection; nextFollowing?: boolean }) => {
    data.nextConnection = holder.current
    data.nextFollowing = holder.unfollow !== undefined
    holder.unfollow?.()
    holder.unfollow = undefined
  })
}
