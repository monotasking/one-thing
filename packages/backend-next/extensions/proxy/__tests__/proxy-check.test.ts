import { describe, expect, it } from 'vitest'
import { createStderrLogger } from '@onething/backend-next/logging'
import { CONNECTIVITY_URL, connectivityFailureOf, connectivityUrlFrom } from '../proxy-check.js'

const caused = (message: string, cause: unknown, code?: string): Error => Object.assign(new Error(message, { cause }), code === undefined ? {} : { code })

describe('proxy 连通性检查:原因码', () => {
  it('隧道被拒(CONNECT 答非 200)与转发时答 407 都算代理拒绝,带状态码', () => {
    expect(connectivityFailureOf(caused('fetch failed', caused('Request was cancelled.', caused('Proxy response (502) !== 200 when HTTP Tunneling', undefined, 'UND_ERR_ABORTED'))), true)).toEqual({ failure: 'proxy_rejected', status: 502, detail: 'HTTP 502' })
    expect(connectivityFailureOf(caused('fetch failed', caused('Proxy Authentication Required (407)', undefined, 'UND_ERR_INVALID_ARG')), true)).toEqual({ failure: 'proxy_rejected', status: 407, detail: 'HTTP 407' })
    expect(connectivityFailureOf(caused('fetch failed', caused('Authentication failed', undefined, 'UND_ERR_SOCKS5_AUTH_FAILED')), true)).toEqual({ failure: 'proxy_rejected', status: null, detail: 'UND_ERR_SOCKS5_AUTH_FAILED' })
  })

  it('连接层的错:经代理时算连不上代理,直连时算连不上检查地址;别的原样带回底层原话,抹掉网址里的账号密码', () => {
    const refused = caused('fetch failed', caused('connect ECONNREFUSED 127.0.0.1:7890', undefined, 'ECONNREFUSED'))
    expect(connectivityFailureOf(refused, true)).toEqual({ failure: 'proxy_unreachable', status: null, detail: 'ECONNREFUSED' })
    expect(connectivityFailureOf(caused('fetch failed', caused('getaddrinfo ENOTFOUND www.gstatic.com', undefined, 'ENOTFOUND')), false)).toEqual({ failure: 'unreachable', status: null, detail: 'ENOTFOUND' })
    expect(connectivityFailureOf(caused('fetch failed', new Error('bad proxy http://user:secret@10.0.0.2:3128 said no')), true)).toEqual({ failure: 'failed', status: null, detail: 'bad proxy http://10.0.0.2:3128 said no' })
  })

  it('检查地址的覆盖只收 http(s) 网址,别的记一行 warn、用缺省', () => {
    const lines: string[] = []
    const log = createStderrLogger('test', (line) => { lines.push(line) })
    expect(connectivityUrlFrom(undefined, log)).toBe(CONNECTIVITY_URL)
    expect(connectivityUrlFrom('http://connectivity.proxy.test/generate_204', log)).toBe('http://connectivity.proxy.test/generate_204')
    expect(connectivityUrlFrom('file:///etc/hosts', log)).toBe(CONNECTIVITY_URL)
    expect(lines.map((line) => (JSON.parse(line) as { msg: string }).msg)).toEqual(['connectivity url override is not an http(s) url, ignored'])
  })
})
