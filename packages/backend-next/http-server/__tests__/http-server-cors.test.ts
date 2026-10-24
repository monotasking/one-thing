import { promises as fs } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { STREAM_PATH, callPath } from '@onething/contract/contract-define'
import { assembleBackend, type Backend } from '../../backend.js'
import { fakeProviderExtension } from '../../extensions/fake-provider/fake-provider-extension.js'

let root: string
let backend: Backend
let baseUrl: string
let token: string
beforeEach(async () => {
  root = await fs.mkdtemp(path.join(os.tmpdir(), 'next-cors-'))
  backend = await assembleBackend({ storeRoot: path.join(root, 'store'), extensions: [fakeProviderExtension], defaults: { providerId: 'fake', modelId: 'fake-1' } })
  const address = backend.address()
  if (address === null) throw new Error('no http')
  baseUrl = address.baseUrl
  token = address.token
})
afterEach(async () => {
  await backend.dispose()
  await fs.rm(root, { recursive: true, force: true })
})

const LIST_PATH = callPath('session', 'list')

function preflight(origin: string): Promise<Response> {
  return fetch(`${baseUrl}${LIST_PATH}`, {
    method: 'OPTIONS',
    headers: { origin, 'access-control-request-method': 'POST', 'access-control-request-headers': 'authorization, content-type' },
  })
}

describe('CORS:只放行回环源与打包页面的 null 源', () => {
  it('回环源的预检不要 token、答 204,回显请求的源,放行 authorization 与 content-type 头和 GET / POST / OPTIONS', async () => {
    for (const origin of ['http://localhost:5175', 'http://127.0.0.1:43123', 'http://[::1]:5174', 'http://localhost']) {
      const response = await preflight(origin)
      expect(response.status).toBe(204)
      expect(response.headers.get('access-control-allow-origin')).toBe(origin)
      expect(response.headers.get('access-control-allow-headers')?.split(',')).toEqual(['authorization', 'content-type'])
      expect(response.headers.get('access-control-allow-methods')?.split(',')).toEqual(['GET', 'POST', 'OPTIONS'])
    }
  })

  it('打包后的 file:// 页面源是字面量 null:预检照样放行、回显 null', async () => {
    const response = await preflight('null')
    expect(response.status).toBe(204)
    expect(response.headers.get('access-control-allow-origin')).toBe('null')
  })

  it('非回环源不回 access-control-allow-origin:预检与带 token 的真请求都没有这个头', async () => {
    for (const origin of ['https://example.com', 'http://localhost.example.com:5175', 'https://localhost:5175']) {
      const response = await preflight(origin)
      expect(response.headers.get('access-control-allow-origin')).toBeNull()
      const real = await fetch(`${baseUrl}${LIST_PATH}`, { method: 'POST', headers: { origin, authorization: `Bearer ${token}`, 'content-type': 'application/json' }, body: '{}' })
      expect(real.status).toBe(200)
      expect(real.headers.get('access-control-allow-origin')).toBeNull()
    }
  })

  it('带回环源的真请求:有 token 时应答带这个头;不带 token 照旧 401(401 也带这个头,页面读得到是没授权)', async () => {
    const origin = 'http://localhost:5175'
    const ok = await fetch(`${baseUrl}${LIST_PATH}`, { method: 'POST', headers: { origin, authorization: `Bearer ${token}`, 'content-type': 'application/json' }, body: '{}' })
    expect(ok.status).toBe(200)
    expect(ok.headers.get('access-control-allow-origin')).toBe(origin)
    const anonymous = await fetch(`${baseUrl}${LIST_PATH}`, { method: 'POST', headers: { origin, 'content-type': 'application/json' }, body: '{}' })
    expect(anonymous.status).toBe(401)
    expect(anonymous.headers.get('access-control-allow-origin')).toBe(origin)
    const noOrigin = await fetch(`${baseUrl}${LIST_PATH}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' })
    expect(noOrigin.status).toBe(401)
  })

  it('事件流 GET /api/stream 的 SSE 应答也带这个头;不带 token 401', async () => {
    const origin = 'http://127.0.0.1:5175'
    const controller = new AbortController()
    const response = await fetch(`${baseUrl}${STREAM_PATH}`, { headers: { origin, authorization: `Bearer ${token}` }, signal: controller.signal })
    try {
      expect(response.status).toBe(200)
      expect(response.headers.get('content-type')).toContain('text/event-stream')
      expect(response.headers.get('access-control-allow-origin')).toBe(origin)
    } finally {
      controller.abort()
    }
    const anonymous = await fetch(`${baseUrl}${STREAM_PATH}`, { headers: { origin } })
    expect(anonymous.status).toBe(401)
  })
})
