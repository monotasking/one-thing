import { execFile } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
const CLI = path.join(ROOT, 'apps/cli-next/bin/onething-next.mjs')
const run = promisify(execFile)

async function call(name, body) {
  const [contract, method] = name.split('/')
  const { stdout } = await run('bun', [CLI, contract, method, '--input', JSON.stringify(body)], { cwd: ROOT, maxBuffer: 256 * 1024 * 1024 }).catch((err) => { throw new Error(`${name}:${String(err.stdout || err.message).slice(0, 400)}`) })
  return JSON.parse(stdout)
}

const namesIn = (dir) => (fs.existsSync(dir) ? fs.readdirSync(dir) : [])

export async function attachLive() {
  const { storeRoot, extensions } = await call('backend/status', {})
  if (!extensions.some(({ id }) => id === 'external')) throw new Error('开着的后端还没有外部扩展,先重新构建、重启')
  const folder = path.join(storeRoot, 'extensions')
  const state = path.join(storeRoot, 'ext')
  const before = new Set(namesIn(folder))
  const stateBefore = new Set(namesIn(state))
  const sessions = []
  return {
    store: storeRoot,
    call: async (name, body) => {
      const answer = await call(name, body)
      if (name === 'session/create') sessions.push(answer.id)
      return answer
    },
    stop: async () => {
      const made = namesIn(folder).filter((id) => !before.has(id))
      for (const id of made) {
        fs.rmSync(path.join(folder, id), { recursive: true, force: true })
        if (!stateBefore.has(id)) fs.rmSync(path.join(state, id), { recursive: true, force: true })
      }
      for (const sessionId of sessions.splice(0)) await call('session/delete', { sessionId })
      return made
    },
  }
}
