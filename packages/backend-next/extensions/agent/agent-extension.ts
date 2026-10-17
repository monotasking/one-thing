import { zValidator } from '@hono/zod-validator'
import { Hono } from 'hono'
import { z } from 'zod'
import { agentContract } from '@onething/contract/agent'
import { ContractError } from '@onething/contract/contract-define'
import { defineExtension, invalidInput, type ExtensionApi } from '@onething/backend-next/extension'
import { AGENT_FILE_PATTERN, cardOf, parseAgentFile, type AgentDefinition } from './agent-definition.js'

export interface AgentSettings extends Record<string, unknown> {
  readonly active: string | null
}

export const agentSettingsSchema = z.object({
  active: z.string().min(1).nullable().default(null),
})

export const AGENT_SYSTEM_SEGMENT = 'agent'

class AgentLibrary {
  private definitions = new Map<string, AgentDefinition>()
  private readonly watching = new Map<string, () => void>()

  constructor(private readonly api: ExtensionApi) {}

  dir(): string {
    return this.api.storage.dir('truth')
  }

  list(): AgentDefinition[] {
    return [...this.definitions.values()].sort((a, b) => a.name.localeCompare(b.name))
  }

  get(name: string): AgentDefinition | null {
    return this.definitions.get(name) ?? null
  }

  async reload(): Promise<void> {
    const files = (await this.api.storage.list('truth')).filter((name) => AGENT_FILE_PATTERN.test(name))
    const next = new Map<string, AgentDefinition>()
    for (const file of files) {
      const path = `${this.dir()}/${file}`
      const text = await this.api.files.readText(path)
      if (text === null) continue
      const definition = parseAgentFile(path, text)
      next.set(definition.name, definition)
      if (!this.watching.has(path)) this.watching.set(path, this.api.files.watch(path, () => { void this.reload() }))
    }
    for (const [path, stop] of this.watching) {
      if (!files.some((file) => `${this.dir()}/${file}` === path)) { stop(); this.watching.delete(path) }
    }
    this.definitions = next
    this.api.environment.invalidate()
  }

  dispose(): void {
    for (const stop of this.watching.values()) stop()
    this.watching.clear()
  }
}

export const agentExtension = defineExtension({
  manifest: {
    id: 'agent',
    name: 'agent 定义',
    version: '0.0.0',
    description: '把 agent 定义成文件:store/ext/agent/truth/<名字>.md,frontmatter 写 name / provider / model / tools(逗号分开),正文是指令。设置 agent.active 点名哪只生效;environment 变换按它填模型、在 system 最前面加一段指令、把工具面裁成它列的那些(账本里已定的模型优先)。已有文件改了自动重读,新加文件经 agent.reload。',
    storage: { kinds: ['truth'] },
    settings: { version: 1, schema: agentSettingsSchema },
  },
  async activate(api) {
    const library = new AgentLibrary(api)
    await library.reload()
    api.onDispose(() => library.dispose())
    api.settings.onChange(() => api.environment.invalidate())
    api.stages.transform('environment', (environment) => {
      const active = api.settings.get<AgentSettings>().active
      const definition = active === null ? null : library.get(active)
      if (definition === null) return undefined
      return {
        ...(definition.providerId === null ? {} : { providerId: definition.providerId }),
        ...(definition.modelId === null ? {} : { modelId: definition.modelId }),
        ...(definition.instructions.length === 0 ? {} : { promptSystem: [{ id: AGENT_SYSTEM_SEGMENT, text: definition.instructions, order: -100 }] }),
        ...(definition.tools === null ? {} : { tools: environment.tools.filter((id) => definition.tools?.includes(id)) }),
      }
    })
    const routes = new Hono()
    routes.post('/api/agent/list', zValidator('json', agentContract.queries.list.input, invalidInput), (c) => c.json({ dir: library.dir(), active: api.settings.get<AgentSettings>().active, agents: library.list().map(cardOf) }))
    routes.post('/api/agent/activate', zValidator('json', agentContract.commands.activate.input, invalidInput), async (c) => {
      const { name } = c.req.valid('json')
      if (name !== null && library.get(name) === null) throw new ContractError('AGENT_NOT_FOUND', `目录里没有这个 agent:${name}(${library.dir()})`)
      await api.settings.patch({ active: name })
      return c.json({ active: name })
    })
    routes.post('/api/agent/reload', zValidator('json', agentContract.commands.reload.input, invalidInput), async (c) => {
      await library.reload()
      return c.json({ agents: library.list().map(cardOf) })
    })
    api.http.mount(routes, [agentContract])
  },
})
