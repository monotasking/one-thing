import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createPublicWeb, type LookupAll, type PublicWeb } from '../capability-local-public-web.js'
import { requestPage } from '../capability-local-request.js'

const opened: Array<() => Promise<unknown>> = []

afterEach(async () => { for (const close of opened.splice(0)) await close() })

const never = new AbortController().signal

function answering(...addresses: string[]): LookupAll {
  return () => Promise.resolve(addresses.map((address) => ({ address, family: address.includes(':') ? 6 : 4 })))
}

const missing: LookupAll = () => Promise.reject(Object.assign(new Error('getaddrinfo ENOTFOUND'), { code: 'ENOTFOUND' }))

function webWith(lookupAll: LookupAll, proxied: typeof fetch | null = null): PublicWeb {
  const web = createPublicWeb({ throughProxy: () => proxied !== null, proxied: proxied ?? (() => Promise.reject(new Error('unused'))), lookupAll })
  opened.push(() => web.close())
  return web
}

async function localServer(): Promise<{ readonly port: number; readonly hits: () => number }> {
  let hits = 0
  const server: Server = createServer((_request, response) => { hits += 1; response.end('secret') })
  await new Promise<void>((resolve) => { server.listen(0, '127.0.0.1', resolve) })
  opened.push(() => new Promise((resolve) => { server.close(resolve) }))
  return { port: (server.address() as AddressInfo).port, hits: () => hits }
}

describe('本机抓取只到公网', () => {
  it('公网域名解析到本机时不连接', async () => {
    const { port, hits } = await localServer()
    await expect(requestPage(webWith(answering('127.0.0.1')).fetch, `http://rebind.example.com:${port}/`, never)).rejects.toMatchObject({ problem: 'internal-address', detail: { host: 'rebind.example.com' } })
    expect(hits()).toBe(0)
  })

  it('检查过的地址就是连接的地址,第二次解析变成本机也连不上', async () => {
    const { port, hits } = await localServer()
    const lookupAll = vi.fn<LookupAll>().mockImplementationOnce(answering('198.18.0.1')).mockImplementation(answering('127.0.0.1'))
    const web = webWith(lookupAll)
    await expect(web.requirePublic(`http://flip.example.com:${port}/`)).resolves.toBeUndefined()
    await expect(requestPage(web.fetch, `http://flip.example.com:${port}/`, never)).rejects.toMatchObject({ problem: 'internal-address' })
    expect(hits()).toBe(0)
  })

  it('网址里直接写本机地址时不连接', async () => {
    const { port, hits } = await localServer()
    await expect(requestPage(webWith(answering('1.1.1.1')).fetch, `http://127.0.0.1:${port}/`, never)).rejects.toMatchObject({ problem: 'internal-address' })
    expect(hits()).toBe(0)
  })

  it('查不到主机说的是查不到主机', async () => {
    await expect(requestPage(webWith(missing).fetch, 'https://typo.example.com/', never)).rejects.toMatchObject({ problem: 'unknown-host', detail: { host: 'typo.example.com' } })
  })

  it('走代理时先在本机查一遍,查出内网就不发', async () => {
    const proxied = vi.fn(async () => new Response('ok', { headers: { 'content-type': 'text/plain' } }))
    await expect(webWith(answering('10.0.0.8'), proxied).fetch('https://wiki.example.com/')).rejects.toMatchObject({ problem: 'internal-address' })
    expect(proxied).not.toHaveBeenCalled()
    expect((await webWith(answering('198.18.0.8'), proxied).fetch('https://example.com/')).status).toBe(200)
    expect((await webWith(missing, proxied).fetch('https://only-proxy-knows.example.com/')).status).toBe(200)
  })

  it('requirePublic 拦下内网、查不到的主机和带密码的网址', async () => {
    await expect(webWith(answering('8.8.8.8', '192.168.1.4')).requirePublic('https://mixed.example.com/')).rejects.toMatchObject({ problem: 'internal-address' })
    await expect(webWith(answering('8.8.8.8')).requirePublic('http://wiki.internal/')).rejects.toMatchObject({ problem: 'internal-address' })
    await expect(webWith(missing).requirePublic('https://intranet.example.com/')).rejects.toMatchObject({ problem: 'unknown-host' })
    await expect(webWith(answering('8.8.8.8')).requirePublic('https://me:pw@example.com/')).rejects.toMatchObject({ problem: 'bad-url' })
    await expect(webWith(answering('8.8.8.8')).requirePublic('https://example.com/')).resolves.toBeUndefined()
  })
})
