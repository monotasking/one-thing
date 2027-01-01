/**
 * **壳的页面死了 / 卡住了,要有人看见,并且救回来**(2027-01-01 真机报障)。
 *
 * 用户在 Mac 上开很多网页、切会话之后「一点整个页面都卡掉」。那一刻的 `shell.jsonl` 里只有一句线索:
 * 主进程往壳的页面推消息时 Electron 报「Render frame was disposed before WebFrameMain could be accessed」,
 * 4 秒后再推一次还是这一句 —— 壳的页面所在的渲染进程已经没了,而且没有重新起来。窗口还在,画面停在最后一帧,
 * 点哪儿都没反应,这就是「卡死」。从前主窗口**没有**接 `render-process-gone` / `unresponsive`,所以日志里
 * 看不出它是崩了、被系统因为内存杀了,还是卡住不动;界面也就一直停在那里。
 *
 * 这只文件做两件事:
 *  ① 把三件事记进日志:壳的渲染进程没了(原因与退出码)、壳的页面卡住 / 缓过来(卡了多久)、
 *     别的子进程没了(GPU 进程崩掉时整扇窗也会停画)。下次再卡,日志里就写着是哪一种;
 *  ② 渲染进程没了就把页面重新载入(和开发时刷新页面是同一条路,网页视图、终端都在主进程里,载入后接回来),
 *     一分钟内最多三次 —— 再多就是一载入就崩,反复载入只会更糟,留给日志。
 *
 * 零 electron import:事件的形状按 Electron 的文档写成结构化端口,真东西由 `main.ts` 递进来,规则在测试里量得到。
 */

export interface RendererGoneDetails {
  readonly reason: string
  readonly exitCode: number
}

export interface WatchedWebContents {
  on(event: 'render-process-gone', listener: (event: unknown, details: RendererGoneDetails) => void): unknown
  on(event: 'unresponsive' | 'responsive', listener: () => void): unknown
  isDestroyed(): boolean
  reload(): void
}

export interface ChildProcessGoneDetails {
  readonly type: string
  readonly reason: string
  readonly exitCode: number
  readonly name?: string
  readonly serviceName?: string
}

export interface WatchedApp {
  on(event: 'child-process-gone', listener: (event: unknown, details: ChildProcessGoneDetails) => void): unknown
}

export interface RendererWatchLog {
  info(message: string, fields?: Record<string, unknown>): void
  warn(message: string, fields?: Record<string, unknown>): void
  error(message: string, fields?: Record<string, unknown>): void
}

export interface RendererWatchOptions {
  readonly now?: () => number
  readonly schedule?: (run: () => void, ms: number) => void
  /** 一段时间里最多重新载入几次。 */
  readonly maxReloads?: number
  readonly windowMs?: number
  /** 没了之后等多久再载入(让 Electron 把旧进程收干净)。 */
  readonly reloadDelayMs?: number
}

export const SHELL_RELOAD_LIMIT = 3
export const SHELL_RELOAD_WINDOW_MS = 60_000
const SHELL_RELOAD_DELAY_MS = 500

/** 接上壳的页面那一份 `webContents`。交回摘不掉的(随窗口一起走),所以不交回拆除。 */
export function watchShellRenderer(contents: WatchedWebContents, log: RendererWatchLog, options: RendererWatchOptions = {}): void {
  const now = options.now ?? Date.now
  const schedule = options.schedule ?? ((run, ms) => { setTimeout(run, ms).unref?.() })
  const maxReloads = options.maxReloads ?? SHELL_RELOAD_LIMIT
  const windowMs = options.windowMs ?? SHELL_RELOAD_WINDOW_MS
  const reloads: number[] = []
  let stuckSince: number | undefined

  contents.on('render-process-gone', (_event, details) => {
    log.error('shell renderer gone', { reason: details.reason, exitCode: details.exitCode })
    if (details.reason === 'clean-exit') return
    const at = now()
    while (reloads.length > 0 && at - (reloads[0] ?? at) > windowMs) reloads.shift()
    if (reloads.length >= maxReloads) {
      log.error('shell renderer keeps dying; not reloading again', { reloads: reloads.length, windowMs })
      return
    }
    reloads.push(at)
    schedule(() => {
      if (contents.isDestroyed()) return
      log.info('shell renderer reloaded', { reason: details.reason, attempt: reloads.length })
      contents.reload()
    }, options.reloadDelayMs ?? SHELL_RELOAD_DELAY_MS)
  })
  contents.on('unresponsive', () => {
    stuckSince = now()
    log.warn('shell renderer unresponsive')
  })
  contents.on('responsive', () => {
    const stuckMs = stuckSince === undefined ? undefined : now() - stuckSince
    stuckSince = undefined
    log.info('shell renderer responsive again', stuckMs === undefined ? {} : { stuckMs })
  })
}

/** 别的子进程没了(GPU、网络、工具进程……)记一行。`clean-exit` 是正常退出,不记。 */
export function watchChildProcesses(app: WatchedApp, log: RendererWatchLog): void {
  app.on('child-process-gone', (_event, details) => {
    if (details.reason === 'clean-exit') return
    log.warn('child process gone', {
      type: details.type,
      reason: details.reason,
      exitCode: details.exitCode,
      ...(details.name ? { name: details.name } : {}),
      ...(details.serviceName ? { serviceName: details.serviceName } : {}),
    })
  })
}
