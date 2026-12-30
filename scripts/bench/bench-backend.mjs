import { spawn } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'

const PASSED_ENV = ['HTTPS_PROXY', 'HTTP_PROXY', 'https_proxy', 'http_proxy', 'LANG', 'TMPDIR']
export const KEY_ENV = { deepseek: 'DEEPSEEK_API_KEY', opencode: 'OPENCODE_API_KEY' }
const LOCAL_HOSTS = '127.0.0.1,localhost'
const running = new Set()

export const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

export const textOf = (value) => (typeof value === 'string' ? value : value?.inline ?? value?.text ?? JSON.stringify(value))

export async function until(what, read, ms = 30_000) {
  const end = Date.now() + ms
  for (;;) {
    const value = await read()
    if (value) return value
    if (Date.now() > end) throw new Error(`等不到:${what}`)
    await sleep(100)
  }
}

export function stopBackends() {
  for (const proc of running) proc.kill('SIGTERM')
}

process.on('SIGINT', () => {
  stopBackends()
  process.exit(130)
})

export async function bootBackend({ dir, code, provider, model }) {
  const home = path.join(dir, 'home')
  const store = path.join(dir, 'store')
  for (const one of [home, store]) fs.mkdirSync(one, { recursive: true })
  const env = {
    ...Object.fromEntries(PASSED_ENV.flatMap((key) => (process.env[key] ? [[key, process.env[key]]] : []))),
    NO_PROXY: LOCAL_HOSTS,
    no_proxy: LOCAL_HOSTS,
    HOME: home,
    SHELL: '/bin/sh',
    PATH: `${path.dirname(process.execPath)}:/usr/bin:/bin:/usr/sbin:/sbin`,
    ONETHING_NEXT_CREDENTIALS_KEYRING: 'file',
    ONETHING_NEXT_MODEL_LISTS: 'off',
    ONETHING_NEXT_PROVIDER: provider,
    ONETHING_NEXT_MODEL: model,
    ONETHING_NEXT_STORE_PATH: store,
    ...(provider === 'fake' ? { ONETHING_NEXT_TEST_EXTENSIONS: '1' } : { [KEY_ENV[provider]]: process.env[KEY_ENV[provider]] }),
  }
  const log = fs.openSync(path.join(dir, 'backend.log'), 'a')
  const proc = spawn(process.execPath, ['--use-env-proxy', '--import', import.meta.resolve('tsx'), path.join(code, 'packages/backend-next/backend-standalone-main.ts'), '--store', store], { cwd: code, env, stdio: ['ignore', log, log] })
  running.add(proc)
  proc.once('exit', () => running.delete(proc))
  const address = await until(`后端起来(${dir}/backend.log)`, () => {
    if (proc.exitCode !== null) throw new Error(`后端退出了,看 ${dir}/backend.log`)
    const file = path.join(store, 'run/http.json')
    if (!fs.existsSync(file)) return undefined
    const found = JSON.parse(fs.readFileSync(file, 'utf8'))
    return found.pid === proc.pid ? found : undefined
  })
  const call = async (name, body) => {
    const response = await fetch(`http://127.0.0.1:${address.port}/api/${name}`, { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${address.token}` }, body: JSON.stringify(body) })
    const text = await response.text()
    if (!response.ok) throw new Error(`${name} ${response.status} ${text.slice(0, 300)}`)
    return JSON.parse(text)
  }
  return { store, call, stop: () => proc.kill('SIGTERM') }
}

export async function runTurn(call, sessionId, text, limitMs) {
  const { runId } = await call('session/send', { sessionId, text })
  const deadline = Date.now() + limitMs
  for (;;) {
    const { records } = await call('session/ledger', { sessionId })
    if (records.some((record) => record.type === 'run/end' && record.data.runId === runId)) return { records, timeout: false }
    if (Date.now() > deadline) {
      await call('session/abort', { sessionId })
      return { records, timeout: true }
    }
    await sleep(300)
  }
}
