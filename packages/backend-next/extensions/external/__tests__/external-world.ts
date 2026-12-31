import { execFileSync } from 'node:child_process'
import { promises as fs } from 'node:fs'
import path from 'node:path'
import { expect } from 'vitest'
import type { World } from '../../../session/__tests__/session-world.js'
import { EXTERNAL_API_TOPICS } from '../external-api.js'

export const textAt = (file: string): Promise<string> => fs.readFile(new URL(file, import.meta.url), 'utf8')
export const SKILL = '../../skills/skills-extension-creator.md'

export async function examples(): Promise<ReadonlyMap<string, string>> {
  const pages = await Promise.all([SKILL, ...EXTERNAL_API_TOPICS.map((topic) => `../external-api-${topic}.md`)].map(textAt))
  const codes = pages.flatMap((page) => [...page.matchAll(/^```ts\n([^]*?)^```$/gm)].map(([, code]) => code)).filter((code) => code.includes('export default defineExtension('))
  const byId = new Map(codes.map((code) => [/\bid: '([^']+)'/.exec(code)![1], code]))
  expect(byId.size).toBe(codes.length)
  return byId
}

export const folder = (world: World, id: string): string => path.join(world.root, 'store', 'extensions', id)

export async function put(world: World, id: string, files: Record<string, string>): Promise<void> {
  for (const [name, text] of Object.entries(files)) {
    const file = path.join(folder(world, id), name)
    await fs.mkdir(path.dirname(file), { recursive: true })
    await fs.writeFile(file, text)
  }
}

export const source = (id: string, body: string, head = ''): string => `import { defineExtension } from '@onething/extension-sdk'\n${head}\nexport default defineExtension({ manifest: { id: '${id}', name: '${id}', version: '1.0.0', description: '${id}' }, activate(api) {\n${body}\n} })\n`
export type Answer = 'allow' | 'deny'

export async function bash(world: World, command: string, answer?: Answer, yolo = true): Promise<{ text: string; asked: string[] }> {
  const session = await world.sessions.create({ workdir: world.workdir })
  await session.configure({ set: { yolo } })
  await session.rename('跑命令', 'user')
  world.fake.respond(({ messages, tools }) => (tools.length === 0 || JSON.stringify(messages).includes('"tool_result"') ? { parts: [{ kind: 'text', text: '好' }] } : { toolCalls: [{ id: 'c', name: 'bash', args: { command, desc: command } }] }))
  const asked: string[] = []
  await session.send({ text: '跑' })
  const done = session.idle()
  const state = { over: false }
  void done.then(() => { state.over = true })
  while (!state.over) {
    const waiting = session.fold().permissions.find((p) => p.decision === null)
    if (waiting !== undefined) {
      asked.push(waiting.title)
      if (answer === undefined) throw new Error(`没料到会问:${waiting.title}`)
      await session.respondPermission(waiting.requestId, answer)
    }
    await new Promise((resolve) => setTimeout(resolve, 10))
  }
  world.fake.respond(null)
  const call = session.fold().messages.flatMap((m) => (m.role === 'assistant' ? m.parts : [])).find((p) => p.kind === 'tool')
  return { text: JSON.stringify(call), asked }
}

export const processesOf = (id: string): number => execFileSync('ps', ['-axo', 'command'], { encoding: 'utf8' }).split('\n').filter((line) => line.startsWith(`onething-extension ${id}`)).length

export const until = async (check: () => boolean | Promise<boolean>, what: string): Promise<void> => {
  const deadline = Date.now() + 8_000
  while (!await check()) {
    if (Date.now() > deadline) throw new Error(`等不到:${what}`)
    await new Promise((resolve) => setTimeout(resolve, 20))
  }
}
