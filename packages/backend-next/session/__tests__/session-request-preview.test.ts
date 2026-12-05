import { promises as fs } from 'node:fs'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { Client, Transport } from '@onething/client-next/client-next'
import { sessionContract } from '@onething/contract/session'
import type { ModelMessage, ToolResultData } from '@onething/contract/stages'
import { defineExtension, type ExtensionDefinition } from '@onething/backend-next/extension'
import { Tool } from '@onething/backend-next/toolkit'
import { agentExtension } from '../../extensions/agent/agent-extension.js'
import { projectInstructionsExtension } from '../../extensions/project-instructions/project-instructions-extension.js'
import { workspaceExtension } from '../../extensions/workspace/workspace-extension.js'
import { requestPreviewText } from '../session-request-preview.js'
import { buildWorld, type World } from './session-world.js'

class ProbeTool extends Tool {
  readonly id = 'probe_on_demand'
  readonly tier = 'on-demand'
  readonly description = '按需加载的探针工具'
  readonly inputSchema = { type: 'object', properties: { word: { type: 'string' } } }
  readonly effects: readonly string[] = []
  parse(args: unknown): unknown { return args }
  run(): Promise<ToolResultData> { return Promise.resolve({ text: '探针跑了' }) }
}

const probeTool = defineExtension({
  manifest: { id: 'probe-tool', name: '探针工具', version: '0', description: '登记一只按需工具 probe_on_demand' },
  activate(api) {
    api.tools.register(new ProbeTool())
  },
})

let world: World | null = null
afterEach(async () => {
  await world?.dispose()
  world = null
})

async function open(extensions: ExtensionDefinition[]) {
  const w = world = await buildWorld({ extensions, http: true })
  const client = new Client(new Transport({ baseUrl: w.address!.baseUrl, token: w.address!.token }))
  return { w, sessions: client.of(sessionContract) }
}

function textOf(message: ModelMessage): string {
  return message.content.map((part) => (part.kind === 'text' ? part.text : '')).join('')
}

describe('session.requestPreview:下一次请求开头那一截的成品', () => {
  it('编程会话:system、工具面与环境块和下一次真发出去的请求逐字相同,按需加载的工具也在里面', async () => {
    const { w, sessions } = await open([agentExtension, workspaceExtension, projectInstructionsExtension, probeTool])
    await fs.writeFile(path.join(w.workdir, 'AGENTS.md'), '项目说明:回答用中文。\n')
    const session = await w.sessions.create({ workdir: w.workdir })
    await sessions.commands.loadTools({ sessionId: session.id, names: ['probe_on_demand'] })
    let preview = await sessions.queries.requestPreview({ sessionId: session.id })
    while (!preview.system.includes('项目说明:回答用中文。')) {
      await new Promise((resolve) => setTimeout(resolve, 5))
      preview = await sessions.queries.requestPreview({ sessionId: session.id })
    }

    await session.send({ text: '你好' })
    await session.idle()
    const sent = w.fake.requests[0]
    expect(preview.system).toBe(sent.system)
    expect(preview.tools).toEqual(sent.tools.map(({ name, description, inputSchema }) => ({ name, description, inputSchema })))
    expect(preview.tools.map((tool) => tool.name)).toContain('probe_on_demand')
    const reminder = sent.messages.filter((message) => message.role === 'system').map(textOf)
    expect(reminder).toEqual([preview.environment])
    expect(preview.environment).toContain(`cwd: ${w.workdir}`)
    expect([preview.providerId, preview.modelId]).toEqual(['fake', 'fake-1'])
  })

  it('text 按发送次序连成一份:模型一行,然后 system、每只工具(名字、说明、参数 schema)、环境块', async () => {
    const { w, sessions } = await open([agentExtension, workspaceExtension, probeTool])
    const session = await w.sessions.create({ workdir: w.workdir })
    await sessions.commands.loadTools({ sessionId: session.id, names: ['probe_on_demand'] })
    const preview = await sessions.queries.requestPreview({ sessionId: session.id })
    const order = [
      `模型 fake / fake-1${preview.thinking === null ? '' : ` · 思考 ${preview.thinking}`}`,
      `══ system ══\n\n${preview.system}`,
      `══ tools(${preview.tools.length}) ══`,
      `── probe_on_demand ──\n\n按需加载的探针工具\n\n${JSON.stringify({ type: 'object', properties: { word: { type: 'string' } } }, null, 2)}`,
      `══ 环境块(挂在下一条用户消息前面) ══\n\n${preview.environment}`,
    ]
    const at = order.map((piece) => preview.text.indexOf(piece))
    expect(at.every((index) => index >= 0)).toBe(true)
    expect([...at].sort((a, b) => a - b)).toEqual(at)
    expect(preview.text.startsWith(order[0])).toBe(true)
    expect(preview.text.endsWith(`${preview.environment}\n`)).toBe(true)
  })

  it('拼成一份时空的那一节写「(无)」,没有思考档就不写思考', () => {
    expect(requestPreviewText({ providerId: 'p', modelId: 'm', thinking: null, system: '', tools: [], environment: null })).toBe([
      '模型 p / m',
      '══ system ══\n\n(无)',
      '══ tools(0) ══\n\n(无)',
      '══ 环境块(挂在下一条用户消息前面) ══\n\n(无)',
    ].join('\n\n') + '\n')
    expect(requestPreviewText({ providerId: 'p', modelId: 'm', thinking: 'high', system: 's', tools: [{ name: 't', description: '', inputSchema: undefined }], environment: 'e' })).toBe([
      '模型 p / m · 思考 high',
      '══ system ══\n\ns',
      '══ tools(1) ══\n\n── t ──\n\nnull',
      '══ 环境块(挂在下一条用户消息前面) ══\n\ne',
    ].join('\n\n') + '\n')
  })

  it('不认识的会话答 SESSION_NOT_FOUND', async () => {
    const { sessions } = await open([])
    await expect(sessions.queries.requestPreview({ sessionId: 'nope' })).rejects.toMatchObject({ code: 'SESSION_NOT_FOUND' })
  })
})
