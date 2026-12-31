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
  const folders = ['extensions', 'skills'].map((name) => path.join(storeRoot, name))
  const state = path.join(storeRoot, 'ext')
  const before = new Set(folders.flatMap((folder) => namesIn(folder).map((id) => path.join(folder, id))))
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
      if (await call('backend/status', {}).then(({ extensions }) => !extensions, () => true)) {
        console.log(`后端没了,这些对话和文件夹没清:${[...sessions, ...folders.flatMap((folder) => namesIn(folder).map((id) => path.join(folder, id))).filter((file) => !before.has(file))].join(' ')}`)
        return []
      }
      const ledgers = await Promise.all(sessions.map((sessionId) => call('session/ledger', { sessionId })))
      const done = JSON.stringify(ledgers.flatMap(({ records }) => records.filter(({ type }) => type === 'toolCall/call')))
      const fresh = folders.flatMap((folder) => namesIn(folder).map((id) => path.join(folder, id))).filter((file) => !before.has(file))
      const made = fresh.filter((file) => done.includes(path.basename(file)))
      for (const file of fresh) if (!made.includes(file)) console.log(`不是跑题时造的,留着:${file}`)
      for (const file of made) {
        const id = path.basename(file)
        fs.rmSync(file, { recursive: true, force: true })
        if (!stateBefore.has(id)) fs.rmSync(path.join(state, id), { recursive: true, force: true })
      }
      for (const sessionId of sessions.splice(0)) await call('session/delete', { sessionId })
      return made
    },
  }
}
