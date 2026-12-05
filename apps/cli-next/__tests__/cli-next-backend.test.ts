import { spawnSync } from 'node:child_process'
import { existsSync, promises as fs, readFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { backendRuntime, versionInRange } from '../src/cli-next-backend.js'
import { CliExit } from '../src/cli-next-output.js'

const here = path.dirname(fileURLToPath(import.meta.url))
const bin = path.resolve(here, '../bin/onething-next.mjs')
const engines = (JSON.parse(readFileSync(path.resolve(here, '../../../package.json'), 'utf8')) as { engines: { node: string } }).engines.node

function runtimeRefusal(command: string): unknown {
  try {
    backendRuntime(command)
  } catch (err) {
    return err instanceof CliExit ? err.payload : err
  }
  return null
}

describe('后端进程用 node 跑(U43)', { timeout: 60_000 }, () => {
  it('versionInRange:下界含、上界不含,缺的段当 0;package.json 的 engines 是它认得的写法', () => {
    const range = '>=22.13 <26'
    expect(versionInRange('24.21.0', range)).toBe(true)
    expect(versionInRange('22.13.0', range)).toBe(true)
    expect(versionInRange('25.9.1', range)).toBe(true)
    expect(versionInRange('22.12.9', range)).toBe(false)
    expect(versionInRange('26.0.0', range)).toBe(false)
    expect(() => versionInRange('24.0.0', '^24')).toThrow(/只认 >= 与 </)
    expect(() => versionInRange('24.0.0', engines)).not.toThrow()
  })

  it('backendRuntime 缺省找 PATH 上的 node,答它的绝对路径与版本;版本在 engines 内', () => {
    const runtime = backendRuntime()
    expect(path.isAbsolute(runtime.execPath)).toBe(true)
    expect(versionInRange(runtime.node, engines)).toBe(true)
  })

  it('指到 bun、不存在的命令、不认 --use-env-proxy 的 node:拒绝,错误码 BACKEND_RUNTIME,说清是哪一种', async () => {
    expect(runtimeRefusal('bun')).toMatchObject({ error: { code: 'BACKEND_RUNTIME', message: expect.stringMatching(/其实是 bun/) } })
    expect(runtimeRefusal(path.join(os.tmpdir(), 'no-such-node-binary'))).toMatchObject({ error: { code: 'BACKEND_RUNTIME', message: expect.stringMatching(/起不来或不是 node/) } })
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'cli-next-old-node-'))
    try {
      const oldNode = path.join(dir, 'node')
      await fs.writeFile(oldNode, `#!/bin/sh\nprintf '%s' '{"execPath":"${oldNode}","node":"22.22.0","bun":null,"envProxy":false}'\n`, { mode: 0o755 })
      expect(runtimeRefusal(oldNode)).toMatchObject({ error: { code: 'BACKEND_RUNTIME', message: expect.stringMatching(/22\.22\.0.*不认 --use-env-proxy/) } })
    } finally {
      await fs.rm(dir, { recursive: true, force: true })
    }
  })

  it('backend start 在 ONETHING_NEXT_NODE 指到 bun 时退出码 1、不拉起后端、不写发现文件', async () => {
    const store = await fs.mkdtemp(path.join(os.tmpdir(), 'cli-next-runtime-'))
    try {
      const result = spawnSync('bun', [bin, 'backend', 'start', '--store', store], { encoding: 'utf8', env: { ...process.env, ONETHING_NEXT_NODE: 'bun' }, timeout: 30_000 })
      expect(result.status, `${result.stdout}\n${result.stderr}`).toBe(1)
      expect(JSON.parse(result.stdout.trim())).toMatchObject({ error: { code: 'BACKEND_RUNTIME' } })
      expect(existsSync(path.join(store, 'run', 'http.json'))).toBe(false)
    } finally {
      await fs.rm(store, { recursive: true, force: true })
    }
  })
})
