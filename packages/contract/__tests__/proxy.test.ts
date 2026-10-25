import { describe, expect, it } from 'vitest'
import { PROXY_URL_ERRORS, proxyContract, proxyUrlProblem } from '../proxy.js'

describe('proxy 契约:代理地址的判据', () => {
  it('开着时:没填、解析不了、没有主机名、协议不对各答一个错误码;http / https / socks5 带主机名的收;关着一律不查', () => {
    expect(proxyUrlProblem(true, '  ')).toBe('PROXY_URL_REQUIRED')
    expect(proxyUrlProblem(true, '127.0.0.1:7890 x')).toBe('PROXY_URL_INVALID')
    expect(proxyUrlProblem(true, 'socks5://')).toBe('PROXY_URL_INVALID')
    expect(proxyUrlProblem(true, 'localhost:7890')).toBe('PROXY_URL_PROTOCOL')
    expect(proxyUrlProblem(true, 'ftp://proxy:21')).toBe('PROXY_URL_PROTOCOL')
    for (const url of ['http://127.0.0.1:7890', ' https://proxy.corp:443 ', 'socks5://user:pass@10.0.0.2:1080']) expect(proxyUrlProblem(true, url)).toBeNull()
    expect(proxyUrlProblem(false, 'not a url')).toBeNull()
  })

  it('错误码就是契约的 errors,每个都有一句人话', () => {
    expect(Object.keys(proxyContract.errors).sort()).toEqual(Object.keys(PROXY_URL_ERRORS).sort())
    for (const sentence of Object.values(PROXY_URL_ERRORS)) expect(sentence.length).toBeGreaterThan(6)
  })
})
