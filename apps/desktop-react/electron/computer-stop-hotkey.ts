import type { ClientActionDone } from '@shared/contracts/client-action'

/**
 * **「停止电脑操控」的全局快捷键**(computer use 第三期)。
 *
 * 模型经电脑操控碰用户 Mac 上的 app 时,onething 往往不在前台,标题栏那一格「正在操控」点不到;
 * 所以有会话占着电脑的那一段,主进程注册一个全局快捷键,按下就中止占着电脑的那一轮(租约随之还掉)。
 *
 * ── 谁开谁关 ─────────────────────────────────────────────────────────────
 * 渲染层看着信号 `computer.status`,有人占着时经 `host:client-action` 说 `setComputerStopHotkey(true)`,
 * 还掉时说 `false`。全局快捷键是整台机器的,只在真有人操控的那一段占着它,别的时候还给别的 app。
 *
 * ── 按下之后 ─────────────────────────────────────────────────────────────
 * 不靠渲染层在场(窗可能关了):主进程拿这台后端此刻的地址(新后端崩溃重拉后地址会换,所以每次现取),
 * 先问 `POST /api/computer/status` 谁占着,再 `POST /api/session/abort` 中止那个会话正在跑的那一轮。
 * 渲染层说的「开」可能已经过期(信号丢了、窗重载了),所以按下时现问,没人占着就什么都不做。
 *
 * 零 electron import:注册与取地址由 `main.ts` 以端口注入,于是这只文件在 vitest(node)里跑得起来。
 */

/** macOS 上是 ⌘⇧Esc(⌘⌥Esc 是系统的强制退出,不碰它)。 */
export const COMPUTER_STOP_ACCELERATOR = 'CommandOrControl+Shift+Escape'

export interface BackendAddress {
  readonly baseUrl: string
  readonly token?: string
}

export interface ComputerStopHotkeyPorts {
  /** Electron `globalShortcut.register` 的约定:被别的 app 占着答 false。 */
  register(accelerator: string, onPress: () => void): boolean
  unregister(accelerator: string): void
  /** 这台后端此刻的地址;还没连上为 undefined。 */
  address(): BackendAddress | undefined
  readonly fetch: typeof fetch
  readonly log: {
    info(message: string, fields?: Record<string, unknown>): void
    warn(message: string, fields?: Record<string, unknown>, error?: unknown): void
  }
}

export class ComputerStopHotkey {
  #active = false

  constructor(private readonly ports: ComputerStopHotkeyPorts) {}

  get active(): boolean {
    return this.#active
  }

  setActive(active: boolean): ClientActionDone {
    if (active === this.#active) return { ok: true }
    if (!active) {
      this.ports.unregister(COMPUTER_STOP_ACCELERATOR)
      this.#active = false
      return { ok: true }
    }
    const registered = this.ports.register(COMPUTER_STOP_ACCELERATOR, () => { void this.press() })
    if (!registered) {
      this.ports.log.warn('computer stop hotkey is taken by another app', { accelerator: COMPUTER_STOP_ACCELERATOR })
      return { ok: false, error: `${COMPUTER_STOP_ACCELERATOR} is taken by another app` }
    }
    this.#active = true
    return { ok: true }
  }

  /** 按下那一下:现问谁占着,中止它那一轮。永不抛。 */
  async press(): Promise<void> {
    const address = this.ports.address()
    if (!address) return
    try {
      const status = await this.#post(address, 'computer/status', {}) as { status?: { holder?: { sessionId?: unknown } | null } }
      const sessionId = status.status?.holder?.sessionId
      if (typeof sessionId !== 'string' || !sessionId) return
      await this.#post(address, 'session/abort', { sessionId })
      this.ports.log.info('computer stopped by hotkey', { sessionId })
    } catch (error) {
      this.ports.log.warn('computer stop hotkey failed', undefined, error)
    }
  }

  dispose(): void {
    this.setActive(false)
  }

  async #post(address: BackendAddress, route: string, body: Record<string, unknown>): Promise<unknown> {
    const response = await this.ports.fetch(`${address.baseUrl}/api/${route}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...(address.token ? { authorization: `Bearer ${address.token}` } : {}) },
      body: JSON.stringify(body),
    })
    if (!response.ok) throw new Error(`POST /api/${route} answered ${response.status}`)
    return response.json()
  }
}
