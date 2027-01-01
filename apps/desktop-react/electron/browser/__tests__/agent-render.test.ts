import { describe, expect, it } from 'vitest'
import { AgentRenderer, RENDER_CONCURRENCY, isInternalAddress, namesInternalHost, type RenderSurface } from '../agent-render.js'

interface FakePage {
  readonly load?: () => Promise<{ ok: true } | { ok: false; error: string }>
  readonly texts?: number[]
  readonly html?: string
  readonly finalUrl?: string
  readonly blocked?: boolean
}

function rig(pages: FakePage[]) {
  const log: string[] = []
  let clock = 0
  const renderer = new AgentRenderer({
    surface: (): RenderSurface => {
      const page = pages.shift() ?? {}
      const texts = [...(page.texts ?? [100, 100, 100])]
      let url = ''
      return {
        load: async (target) => {
          log.push(`load ${target}`)
          url = page.finalUrl ?? target
          return page.load ? page.load() : { ok: true }
        },
        url: () => url,
        title: () => '标题',
        evaluate: (code) => {
          if (code.includes('innerText')) return Promise.resolve({ ok: true, value: texts.length > 1 ? texts.shift() : texts[0] })
          return Promise.resolve({ ok: true, value: page.html ?? '<html><body>正文</body></html>' })
        },
        blocked: () => page.blocked === true,
        destroy: () => { log.push('destroy') },
      }
    },
    // 下一拍才醒:已经落地的加载先赢,永远不落地的加载才轮到超时。
    sleep: (ms) => new Promise((resolve) => { setImmediate(() => { clock += ms; resolve() }) }),
    now: () => clock,
  })
  return { renderer, log }
}

describe('替 web_fetch 抓页的那块看不见的页面', () => {
  it('打开、等正文不再变、交回整页与最终网址,用完就关', async () => {
    const { renderer, log } = rig([{ texts: [0, 40, 120, 120, 120], finalUrl: 'https://example.com/final' }])
    const outcome = await renderer.fetchPage('https://example.com/start')
    expect(outcome).toEqual({ kind: 'page', page: { url: 'https://example.com/final', title: '标题', html: '<html><body>正文</body></html>' } })
    expect(log).toEqual(['load https://example.com/start', 'destroy'])
  })

  it('不是 http / https、带用户名、内网地址的网址不开', async () => {
    const { renderer, log } = rig([])
    expect(await renderer.fetchPage('file:///etc/passwd')).toEqual({ kind: 'problem', problem: 'bad-url' })
    expect(await renderer.fetchPage('https://user:pw@example.com/')).toEqual({ kind: 'problem', problem: 'bad-url' })
    expect(await renderer.fetchPage('http://127.0.0.1:8787/api')).toEqual({ kind: 'problem', problem: 'blocked' })
    expect(await renderer.fetchPage('http://router.local/')).toEqual({ kind: 'problem', problem: 'blocked' })
    expect(log).toEqual([])
  })

  it('请求那一层拦下了主页面(跳到内网)答 blocked,加载失败答 load-failed,都关掉那块页面', async () => {
    const { renderer, log } = rig([{ blocked: true, load: () => Promise.resolve({ ok: false, error: 'ERR_BLOCKED_BY_CLIENT' }) }, { load: () => Promise.resolve({ ok: false, error: 'ERR_NAME_NOT_RESOLVED' }) }])
    expect(await renderer.fetchPage('https://example.com/a')).toEqual({ kind: 'problem', problem: 'blocked' })
    expect(await renderer.fetchPage('https://example.com/b')).toEqual({ kind: 'problem', problem: 'load-failed' })
    expect(log.filter((line) => line === 'destroy')).toHaveLength(2)
  })

  it('加载一直不完答 timeout', async () => {
    const { renderer, log } = rig([{ load: () => new Promise(() => undefined) }])
    expect(await renderer.fetchPage('https://example.com/slow')).toEqual({ kind: 'problem', problem: 'timeout' })
    expect(log).toContain('destroy')
  })

  it(`同时最多开 ${RENDER_CONCURRENCY} 块,多的排队`, async () => {
    const releases: (() => void)[] = []
    let open = 0
    let most = 0
    const slow = (): FakePage => ({
      load: () => new Promise((resolve) => {
        open += 1
        most = Math.max(most, open)
        releases.push(() => { open -= 1; resolve({ ok: true }) })
      }),
    })
    const renderer = new AgentRenderer({
      surface: () => {
        const page = slow()
        return { load: () => page.load?.() ?? Promise.resolve({ ok: true }), url: () => 'https://example.com/', title: () => '', evaluate: (code) => Promise.resolve({ ok: true, value: code.includes('innerText') ? 5 : '<p>x</p>' }), blocked: () => false, destroy: () => undefined }
      },
      sleep: () => new Promise((resolve) => { setImmediate(resolve) }),
    })
    const all = [1, 2, 3, 4].map((n) => renderer.fetchPage(`https://example.com/${n}`))
    for (let round = 0; round < 50 && (releases.length > 0 || open > 0 || most === 0); round += 1) {
      await new Promise((resolve) => { setImmediate(resolve) })
      releases.shift()?.()
    }
    await Promise.all(all)
    expect(most).toBeLessThanOrEqual(RENDER_CONCURRENCY)
  })
})

describe('本机 / 内网地址的判据', () => {
  it.each([
    ['localhost', true], ['a.localhost', true], ['printer', true], ['nas.lan', true], ['10.0.0.1', true], ['192.168.1.1', true], ['172.20.0.1', true],
    ['169.254.169.254', true], ['[::1]', true], ['[fe80::1]', true], ['[fd00::1]', true], ['[::ffff:127.0.0.1]', true],
    ['example.com', false], ['8.8.8.8', false], ['198.18.0.5', false], ['[2606:4700::1111]', false],
  ])('%s → %s', (host, internal) => {
    expect(namesInternalHost(host)).toBe(internal)
  })

  it('认不出的地址一律当内网', () => {
    expect(isInternalAddress('not-an-ip')).toBe(true)
  })
})
