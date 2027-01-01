import { describe, expect, it } from 'vitest'
import { watchChildProcesses, watchShellRenderer, type RendererGoneDetails, type WatchedWebContents } from '../renderer-watch'

/**
 * 壳的页面死了 / 卡住了:记下来,并且在一分钟最多三次的限度里重新载入(2027-01-01 真机报障,判词在 `../renderer-watch.ts`)。
 */
function rig() {
  const listeners = new Map<string, (...args: unknown[]) => void>()
  const lines: string[] = []
  const pending: Array<() => void> = []
  let clock = 1_000
  let reloads = 0
  const contents: WatchedWebContents = {
    on: ((event: string, listener: (...args: unknown[]) => void) => { listeners.set(event, listener) }) as WatchedWebContents['on'],
    isDestroyed: () => false,
    reload: () => { reloads += 1 },
  }
  const log = {
    info: (m: string, f?: Record<string, unknown>) => { lines.push(`info ${m} ${JSON.stringify(f ?? {})}`) },
    warn: (m: string, f?: Record<string, unknown>) => { lines.push(`warn ${m} ${JSON.stringify(f ?? {})}`) },
    error: (m: string, f?: Record<string, unknown>) => { lines.push(`error ${m} ${JSON.stringify(f ?? {})}`) },
  }
  watchShellRenderer(contents, log, { now: () => clock, schedule: (run) => { pending.push(run) } })
  const gone = (details: RendererGoneDetails): void => {
    listeners.get('render-process-gone')?.({}, details)
    for (const run of pending.splice(0)) run()
  }
  return {
    lines,
    gone,
    fire: (event: string) => listeners.get(event)?.(),
    tick: (ms: number) => { clock += ms },
    reloads: () => reloads,
  }
}

describe('壳的渲染进程', () => {
  it('没了:记下原因与退出码,然后重新载入', () => {
    const r = rig()
    r.gone({ reason: 'oom', exitCode: 9 })
    expect(r.lines[0]).toBe('error shell renderer gone {"reason":"oom","exitCode":9}')
    expect(r.reloads()).toBe(1)
  })

  it('正常退出不载入', () => {
    const r = rig()
    r.gone({ reason: 'clean-exit', exitCode: 0 })
    expect(r.reloads()).toBe(0)
  })

  it('一分钟里最多载入三次,过了一分钟又能载入', () => {
    const r = rig()
    for (let i = 0; i < 4; i += 1) r.gone({ reason: 'crashed', exitCode: 11 })
    expect(r.reloads()).toBe(3)
    expect(r.lines.some((line) => line.startsWith('error shell renderer keeps dying'))).toBe(true)
    r.tick(61_000)
    r.gone({ reason: 'crashed', exitCode: 11 })
    expect(r.reloads()).toBe(4)
  })

  it('卡住与缓过来都记一行,缓过来那一行写着卡了多久', () => {
    const r = rig()
    r.fire('unresponsive')
    r.tick(4_000)
    r.fire('responsive')
    expect(r.lines).toEqual(['warn shell renderer unresponsive {}', 'info shell renderer responsive again {"stuckMs":4000}'])
  })
})

describe('别的子进程', () => {
  it('GPU 进程崩了记一行;正常退出不记', () => {
    let listener: ((event: unknown, details: { type: string; reason: string; exitCode: number }) => void) | undefined
    const lines: string[] = []
    watchChildProcesses({ on: (_event, l) => { listener = l } }, {
      info: () => undefined,
      error: () => undefined,
      warn: (m, f) => { lines.push(`${m} ${JSON.stringify(f)}`) },
    })
    listener?.({}, { type: 'Utility', reason: 'clean-exit', exitCode: 0 })
    listener?.({}, { type: 'GPU', reason: 'crashed', exitCode: 5 })
    expect(lines).toEqual(['child process gone {"type":"GPU","reason":"crashed","exitCode":5}'])
  })
})
