import { describe, expect, it, vi } from 'vitest'
import { parseClientAction, runClientAction, SYSTEM_SETTINGS_URLS, type ClientActionPorts } from '../client-action'

/**
 * `host:client-action` 的主进程那一半(第④步批 1,决策 D5 / D278)。载荷来自渲染进程,所以判据住在收件
 * 这一侧:四个动词逐格校验,不合规矩的一律拒、永不抛;合规矩的才交给 Electron 那几下(这里是替身)。
 */
function ports(): ClientActionPorts & { calls: string[] } {
  const calls: string[] = []
  return {
    calls,
    showOpenDialog: vi.fn(async request => {
      calls.push(`dialog:${(request.properties ?? []).join(',')}`)
      return { canceled: false, filePaths: ['/picked'] }
    }),
    openExternal: vi.fn(async url => { calls.push(`external:${url}`) }),
    openPath: vi.fn(async filePath => { calls.push(`open:${filePath}`); return '' }),
    revealPath: vi.fn(filePath => { calls.push(`reveal:${filePath}`) }),
    backendStatus: vi.fn(() => { calls.push('backend:status'); return { phase: 'running' as const, pid: 42, port: 8787, ownedByDesktop: true } }),
    restartBackend: vi.fn(async () => { calls.push('backend:restart'); return { ok: true as const } }),
    revealBackendLog: vi.fn(() => { calls.push('backend:log') }),
    setWindowBackground: vi.fn(color => { calls.push(`background:${color}`) }),
    openSystemSettings: vi.fn(async url => { calls.push(`system:${url}`) }),
    setComputerStopHotkey: vi.fn(active => { calls.push(`hotkey:${String(active)}`); return { ok: true as const } }),
    computerMiniWindow: vi.fn(request => { calls.push(`mini:${request.op}`); return { ok: true as const } }),
  }
}

describe('parseClientAction', () => {
  it('openExternal 只放行 http(s) 与 mailto', () => {
    expect(parseClientAction({ kind: 'openExternal', url: 'https://example.test/x' })).toEqual({ kind: 'openExternal', url: 'https://example.test/x' })
    expect(parseClientAction({ kind: 'openExternal', url: 'mailto:a@b.test' })).toMatchObject({ kind: 'openExternal' })
    expect(parseClientAction({ kind: 'openExternal', url: 'file:///etc/passwd' })).toEqual({ error: 'scheme file: is not allowed' })
    expect(parseClientAction({ kind: 'openExternal', url: 'not a url' })).toEqual({ error: 'url is not a valid absolute URL' })
  })

  it('openPath / revealPath 只收绝对路径', () => {
    expect(parseClientAction({ kind: 'revealPath', path: '/Users/x/a.txt' })).toEqual({ kind: 'revealPath', path: '/Users/x/a.txt' })
    expect(parseClientAction({ kind: 'openPath', path: 'relative/a' })).toEqual({ error: 'path must be absolute' })
    expect(parseClientAction({ kind: 'openPath', path: '' })).toEqual({ error: 'path is required' })
  })

  it('showOpenDialog 只认契约里那几个词;认不出的 kind 一律拒', () => {
    expect(parseClientAction({ kind: 'showOpenDialog', request: { properties: ['openDirectory', 'createDirectory'], title: 't' } }))
      .toEqual({ kind: 'showOpenDialog', request: { properties: ['openDirectory', 'createDirectory'], title: 't' } })
    expect(parseClientAction({ kind: 'showOpenDialog', request: { properties: ['openDirectory', 'treatPackageAsDirectory'] } }))
      .toMatchObject({ error: expect.stringContaining('unknown dialog property') })
    expect(parseClientAction({ kind: 'showOpenDialog', request: { filters: [{ name: 'x' }] } }))
      .toMatchObject({ error: expect.stringContaining('filter') })
    expect(parseClientAction({ kind: 'runCommand', command: 'rm -rf /' })).toMatchObject({ error: expect.stringContaining('unknown client action') })
    expect(parseClientAction(null)).toEqual({ error: 'client action must be an object' })
  })
})

describe('runClientAction', () => {
  it('setWindowBackground 只收 #rrggbb', async () => {
    const p = ports()
    await expect(runClientAction({ kind: 'setWindowBackground', color: '#282a36' }, p)).resolves.toEqual({ ok: true })
    for (const color of ['red', '#fff', '#282a3680', 7, undefined]) {
      await expect(runClientAction({ kind: 'setWindowBackground', color }, p)).resolves.toMatchObject({ ok: false })
    }
    expect(p.calls).toEqual(['background:#282a36'])
  })

  it('合规矩的交给端口,答契约里那一支', async () => {
    const p = ports()
    await expect(runClientAction({ kind: 'revealPath', path: '/a/b' }, p)).resolves.toEqual({ ok: true })
    await expect(runClientAction({ kind: 'openExternal', url: 'https://example.test' }, p)).resolves.toEqual({ ok: true })
    await expect(runClientAction({ kind: 'showOpenDialog', request: { properties: ['openFile'] } }, p))
      .resolves.toEqual({ canceled: false, filePaths: ['/picked'] })
    expect(p.calls).toEqual(['reveal:/a/b', 'external:https://example.test', 'dialog:openFile'])
  })

  it('不合规矩的一下都不做;端口失败折成结局,永不抛', async () => {
    const p = ports()
    await expect(runClientAction({ kind: 'openExternal', url: 'javascript:alert(1)' }, p)).resolves.toMatchObject({ ok: false })
    await expect(runClientAction({ kind: 'showOpenDialog', request: { properties: ['bogus'] } }, p))
      .resolves.toEqual({ canceled: true, filePaths: [] })
    expect(p.calls).toEqual([])

    p.openPath = vi.fn(async () => 'No application knows how to open this')
    await expect(runClientAction({ kind: 'openPath', path: '/a' }, p)).resolves.toEqual({ ok: false, error: 'No application knows how to open this' })
    p.openExternal = vi.fn(async () => { throw new Error('boom') })
    await expect(runClientAction({ kind: 'openExternal', url: 'https://x.test' }, p)).resolves.toEqual({ ok: false, error: 'boom' })
  })
})

describe('后端那三个动词(第④步批 2b)', () => {
  it('不收参数:渲染层多塞的格子一律丢掉,地址与日志路径只由主进程自己知道', () => {
    expect(parseClientAction({ kind: 'backendStatus', pid: 1 })).toEqual({ kind: 'backendStatus' })
    expect(parseClientAction({ kind: 'restartBackend', path: '/etc' })).toEqual({ kind: 'restartBackend' })
    expect(parseClientAction({ kind: 'revealBackendLog', path: '/etc/passwd' })).toEqual({ kind: 'revealBackendLog' })
  })

  it('三下各打到自己那一口', async () => {
    const p = ports()
    await expect(runClientAction({ kind: 'backendStatus' }, p)).resolves.toMatchObject({ phase: 'running', port: 8787 })
    await expect(runClientAction({ kind: 'restartBackend' }, p)).resolves.toEqual({ ok: true })
    await expect(runClientAction({ kind: 'revealBackendLog' }, p)).resolves.toEqual({ ok: true })
    expect(p.calls).toEqual(['backend:status', 'backend:restart', 'backend:log'])
  })

  it('那一口抛了也永不抛:状态答 idle + 原因,别的答 ok:false', async () => {
    const p = ports()
    p.backendStatus = () => { throw new Error('boom') }
    p.restartBackend = async () => { throw new Error('nope') }
    await expect(runClientAction({ kind: 'backendStatus' }, p)).resolves.toEqual({ phase: 'idle', error: 'boom' })
    await expect(runClientAction({ kind: 'restartBackend' }, p)).resolves.toEqual({ ok: false, error: 'nope' })
  })
})

describe('电脑操控的两个动词', () => {
  it('openSystemSettings 只收两个词,地址由主进程拼;别的平台没有这一口就答做不了', async () => {
    expect(parseClientAction({ kind: 'openSystemSettings', pane: 'accessibility' })).toEqual({ kind: 'openSystemSettings', pane: 'accessibility' })
    expect(parseClientAction({ kind: 'openSystemSettings', pane: 'x-apple.systempreferences:evil' })).toEqual({ error: 'pane must be accessibility or screenRecording' })
    const p = ports()
    await expect(runClientAction({ kind: 'openSystemSettings', pane: 'screenRecording' }, p)).resolves.toEqual({ ok: true })
    expect(p.calls).toEqual([`system:${SYSTEM_SETTINGS_URLS.screenRecording}`])
    delete p.openSystemSettings
    await expect(runClientAction({ kind: 'openSystemSettings', pane: 'accessibility' }, p)).resolves.toEqual({ ok: false, error: 'system settings are only on macOS' })
  })

  it('computerMiniWindow 逐格校验 op 与会话 id', async () => {
    expect(parseClientAction({ kind: 'computerMiniWindow', request: { op: 'holding', sessionId: 's1', autoOpen: true } })).toEqual({ kind: 'computerMiniWindow', request: { op: 'holding', sessionId: 's1', autoOpen: true } })
    expect(parseClientAction({ kind: 'computerMiniWindow', request: { op: 'holding', sessionId: null, autoOpen: false } })).toMatchObject({ kind: 'computerMiniWindow' })
    expect(parseClientAction({ kind: 'computerMiniWindow', request: { op: 'holding', sessionId: '', autoOpen: true } })).toEqual({ error: 'sessionId must be a string or null' })
    expect(parseClientAction({ kind: 'computerMiniWindow', request: { op: 'holding', sessionId: 's1' } })).toEqual({ error: 'autoOpen must be a boolean' })
    expect(parseClientAction({ kind: 'computerMiniWindow', request: { op: 'openSession' } })).toEqual({ error: 'sessionId is required' })
    expect(parseClientAction({ kind: 'computerMiniWindow', request: { op: 'fly' } })).toEqual({ error: 'unknown mini window op "fly"' })
    const p = ports()
    await expect(runClientAction({ kind: 'computerMiniWindow', request: { op: 'toggle' } }, p)).resolves.toEqual({ ok: true })
    expect(p.calls).toEqual(['mini:toggle'])
  })

  it('setComputerStopHotkey 只收布尔', async () => {
    expect(parseClientAction({ kind: 'setComputerStopHotkey', active: 'yes' })).toEqual({ error: 'active must be a boolean' })
    const p = ports()
    await expect(runClientAction({ kind: 'setComputerStopHotkey', active: true }, p)).resolves.toEqual({ ok: true })
    expect(p.calls).toEqual(['hotkey:true'])
  })
})
