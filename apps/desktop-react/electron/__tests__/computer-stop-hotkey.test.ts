import { describe, expect, it, vi } from 'vitest'
import { COMPUTER_STOP_ACCELERATOR, ComputerStopHotkey, type ComputerStopHotkeyPorts } from '../computer-stop-hotkey'

/**
 * 「停止电脑操控」的全局快捷键:有人占着电脑时才注册;按下时现问后端谁占着,中止那个会话这一轮;没人占着什么都不做。
 */
function rig(holder: string | null, options: { taken?: boolean; address?: boolean } = {}) {
  const posts: Array<{ url: string; body: unknown; auth: string | null }> = []
  let pressed: (() => void) | undefined
  const ports: ComputerStopHotkeyPorts = {
    register: vi.fn((accelerator: string, onPress: () => void) => {
      if (options.taken) return false
      expect(accelerator).toBe(COMPUTER_STOP_ACCELERATOR)
      pressed = onPress
      return true
    }),
    unregister: vi.fn(() => { pressed = undefined }),
    address: () => (options.address === false ? undefined : { baseUrl: 'http://127.0.0.1:9', token: 't0k' }),
    fetch: vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
      const headers = new Headers(init?.headers)
      posts.push({ url: String(input), body: JSON.parse(String(init?.body)), auth: headers.get('authorization') })
      const body = String(input).endsWith('/api/computer/status') ? { status: { holder: holder === null ? null : { sessionId: holder, app: 'Notes', since: 0 } } } : { aborted: true }
      return new Response(JSON.stringify(body), { status: 200 })
    }) as unknown as typeof fetch,
    log: { info: vi.fn(), warn: vi.fn() },
  }
  return { ports, posts, press: () => pressed?.() }
}

describe('ComputerStopHotkey', () => {
  it('开了才注册,关了就还;重复开关不重复注册', () => {
    const { ports } = rig('s1')
    const hotkey = new ComputerStopHotkey(ports)
    expect(hotkey.setActive(true)).toEqual({ ok: true })
    expect(hotkey.setActive(true)).toEqual({ ok: true })
    expect(ports.register).toHaveBeenCalledTimes(1)
    hotkey.setActive(false)
    expect(ports.unregister).toHaveBeenCalledWith(COMPUTER_STOP_ACCELERATOR)
    expect(hotkey.active).toBe(false)
  })

  it('被别的 app 占了答 ok:false,不当作开着', () => {
    const { ports } = rig('s1', { taken: true })
    const hotkey = new ComputerStopHotkey(ports)
    expect(hotkey.setActive(true)).toMatchObject({ ok: false })
    expect(hotkey.active).toBe(false)
  })

  it('按下:先问谁占着,再带 Bearer 中止那个会话', async () => {
    const r = rig('s1')
    const hotkey = new ComputerStopHotkey(r.ports)
    hotkey.setActive(true)
    await hotkey.press()
    expect(r.posts).toEqual([
      { url: 'http://127.0.0.1:9/api/computer/status', body: {}, auth: 'Bearer t0k' },
      { url: 'http://127.0.0.1:9/api/session/abort', body: { sessionId: 's1' }, auth: 'Bearer t0k' },
    ])
  })

  it('没人占着、或后端还没连上,什么都不中止', async () => {
    const idle = rig(null)
    await new ComputerStopHotkey(idle.ports).press()
    expect(idle.posts.map((p) => p.url)).toEqual(['http://127.0.0.1:9/api/computer/status'])
    const offline = rig('s1', { address: false })
    await new ComputerStopHotkey(offline.ports).press()
    expect(offline.posts).toEqual([])
  })
})
