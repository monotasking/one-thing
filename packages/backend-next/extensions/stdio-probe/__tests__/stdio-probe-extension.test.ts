import { promises as fs } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { assembleBackend, type Backend } from '../../../backend.js'
import { stdioProbeExtension, type StdioProbeExports } from '../stdio-probe-extension.js'

const alive = (pid: number | null): boolean => { if (pid === null) return false; try { process.kill(pid, 0); return true } catch { return false } }
let root: string
let backend: Backend
beforeEach(async () => {
  root = await fs.mkdtemp(path.join(os.tmpdir(), 'next-stdio-probe-'))
  backend = await assembleBackend({ storeRoot: path.join(root, 'store'), extensions: [stdioProbeExtension], defaults: { providerId: 'fake', modelId: 'fake-1' }, http: false })
})
afterEach(async () => {
  await backend.dispose()
  await fs.rm(root, { recursive: true, force: true })
})

describe('T13 扩展拥有一个 stdio 子进程', () => {
  it('激活时起、能对话、记在 processes 表上;停用后子进程没了、表上零残留', async () => {
    const probe = backend.host.exportsOf('stdio-probe') as StdioProbeExports
    expect(alive(probe.pid)).toBe(true)
    expect(await probe.ask('ping')).toBe('echo:ping')
    expect(backend.processes.list().map((r) => [r.owner, r.kind, r.pid])).toEqual([['ext:stdio-probe', 'child', probe.pid]])
    await backend.host.deactivate('stdio-probe')
    expect(backend.processes.list()).toEqual([])
    expect(alive(probe.pid)).toBe(false)
  })
})
