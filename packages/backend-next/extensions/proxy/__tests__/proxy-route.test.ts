import { describe, expect, it } from 'vitest'
import { bypassRuleMatches, bypassRulesOf, environmentProxyOf, hostnameOf, isLoopbackHost, proxyStateOf, routeOf } from '../proxy-route.js'
import { proxySettingsSchema, type ProxySettings } from '../proxy-settings.js'

const saved = (fields: Partial<ProxySettings> = {}): ProxySettings => ({ source: 'settings', enabled: true, url: 'http://127.0.0.1:7890', bypass: '', ...fields })

describe('proxy 分路:回环、不走代理的地址、来源', () => {
  it('回环地址永远直连:localhost、*.localhost、127.0.0.0/8、::1 与映射的 IPv4 回环;别的不算', () => {
    for (const url of ['http://localhost:1/', 'http://app.localhost/', 'http://127.0.0.1:8787/', 'http://127.9.9.9/', 'http://[::1]:3000/', 'http://[::ffff:127.0.0.1]/']) {
      expect(isLoopbackHost(hostnameOf(url))).toBe(true)
      expect(routeOf(hostnameOf(url), saved({ bypass: '' }))).toBe('direct')
      expect(routeOf(hostnameOf(url), { source: 'environment', enabled: false, url: '', bypass: '' })).toBe('direct')
    }
    for (const url of ['http://128.0.0.1/', 'http://localhost.example.com/', 'http://0.0.0.0/', 'http://[::2]/', 'https://api.deepseek.com/']) expect(isLoopbackHost(hostnameOf(url))).toBe(false)
  })

  it('不走代理的地址:分号或逗号分隔、不分大小写;精确、*.x 只子域名、.x 含自己、前缀*、<local>、单独 *', () => {
    expect(bypassRulesOf(' localhost; *.Local ,, 192.168.* ;')).toEqual(['localhost', '*.local', '192.168.*'])
    expect(bypassRuleMatches('api.example.com', 'api.example.com')).toBe(true)
    expect(bypassRuleMatches('example.com', '*.example.com')).toBe(false)
    expect(bypassRuleMatches('a.example.com', '*.example.com')).toBe(true)
    expect(bypassRuleMatches('example.com', '.example.com')).toBe(true)
    expect(bypassRuleMatches('deep.a.example.com', '.example.com')).toBe(true)
    expect(bypassRuleMatches('notexample.com', '.example.com')).toBe(false)
    expect(bypassRuleMatches('192.168.1.20', '192.168.*')).toBe(true)
    expect(bypassRuleMatches('nas', '<local>')).toBe(true)
    expect(bypassRuleMatches('nas.lan', '<local>')).toBe(false)
    expect(bypassRuleMatches('anything.test', '*')).toBe(true)
    expect(bypassRuleMatches('fd00::1', '[fd00::1]')).toBe(true)
  })

  it('source settings:开着且没被绕开走代理,命中 bypass 或关着直连;source environment 交给环境变量那一只', () => {
    expect(routeOf('api.openai.com', saved())).toBe('proxy')
    expect(routeOf('api.openai.com', saved({ bypass: 'localhost;*.openai.com' }))).toBe('direct')
    expect(routeOf('API.OPENAI.COM'.toLowerCase(), saved({ bypass: '*.OpenAI.com' }))).toBe('direct')
    expect(routeOf('api.openai.com', saved({ enabled: false }))).toBe('direct')
    expect(routeOf('api.openai.com', { source: 'environment', enabled: true, url: 'http://ignored:1', bypass: '' })).toBe('environment')
  })

  it('环境变量:大小写都认、小写优先(与 undici 的 EnvHttpProxyAgent 同序);state 在没存过时照它答', () => {
    const env = environmentProxyOf({ HTTPS_PROXY: 'http://upper:1', https_proxy: 'http://lower:2', HTTP_PROXY: 'http://plain:3', NO_PROXY: 'corp.local' })
    expect(env).toEqual({ httpProxy: 'http://plain:3', httpsProxy: 'http://lower:2', noProxy: 'corp.local' })
    const defaults = proxySettingsSchema.parse({})
    expect(defaults).toEqual({ source: 'environment', enabled: false, url: '', bypass: '' })
    expect(proxyStateOf(defaults, env)).toEqual({ source: 'environment', enabled: true, url: 'http://lower:2', bypass: 'corp.local' })
    expect(proxyStateOf(defaults, environmentProxyOf({ HTTP_PROXY: 'http://only-http:3' }))).toEqual({ source: 'environment', enabled: true, url: 'http://only-http:3', bypass: '' })
    expect(proxyStateOf(defaults, environmentProxyOf({}))).toEqual({ source: 'environment', enabled: false, url: '', bypass: '' })
    expect(proxyStateOf(saved({ enabled: false, url: 'socks5://h:1', bypass: 'x' }), env)).toEqual({ source: 'settings', enabled: false, url: 'socks5://h:1', bypass: 'x' })
  })

  it('设置的 schema:source settings 且开着时 url 不合就不收(没填 / 解析不了 / 协议不对),关着与 source environment 时不查', () => {
    expect(proxySettingsSchema.safeParse(saved()).success).toBe(true)
    expect(proxySettingsSchema.safeParse(saved({ url: 'socks5://user:pass@10.0.0.2:1080' })).success).toBe(true)
    for (const url of ['', '   ', 'http//nope', 'ftp://127.0.0.1:21', 'socks5://']) expect(proxySettingsSchema.safeParse(saved({ url })).success).toBe(false)
    expect(proxySettingsSchema.safeParse(saved({ enabled: false, url: 'http//half' })).success).toBe(true)
    expect(proxySettingsSchema.safeParse({ source: 'environment', enabled: true, url: 'garbage' }).success).toBe(true)
  })
})
