import { randomBytes } from 'node:crypto'
import { ContractError } from '@onething/contract/contract-define'
import type { EndpointEntry } from './openai-compatible-settings.js'

export const GENERATED_ID_PREFIX = 'custom-'

export function checkedName(raw: string): string {
  const name = raw.trim()
  if (name.length === 0) throw new ContractError('NAME_EMPTY', '端点的名字不能是空的')
  return name
}

export function checkedEndpointUrl(raw: string): string {
  const trimmed = raw.trim()
  const url = URL.parse(trimmed)
  if (url === null || (url.protocol !== 'http:' && url.protocol !== 'https:') || url.hostname.length === 0) {
    throw new ContractError('BASE_URL_INVALID', `端点地址要是 http 或 https 网址:${trimmed}`)
  }
  return trimmed.replace(/\/+$/, '')
}

export function freshEndpointId(taken: readonly EndpointEntry[]): string {
  const used = new Set(taken.map((entry) => entry.id))
  for (;;) {
    const id = `${GENERATED_ID_PREFIX}${randomBytes(4).toString('hex')}`
    if (!used.has(id)) return id
  }
}

export function requireEndpoint(entries: readonly EndpointEntry[], id: string): EndpointEntry {
  const found = entries.find((entry) => entry.id === id)
  if (found === undefined) throw new ContractError('ENDPOINT_NOT_FOUND', `这个空间里没有端点 ${id}`)
  return found
}
