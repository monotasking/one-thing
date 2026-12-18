import { zValidator } from '@hono/zod-validator'
import { Hono } from 'hono'
import { agentContract, agentKindSchema } from '@onething/contract/agent'
import { ContractError } from '@onething/contract/contract-define'
import { DEFAULT_SPACE_ID } from '@onething/contract/spaces'
import type { ModelChoice, TaskIdentity } from '@onething/contract/stages'
import { defineExtension, invalidInput, type ExtensionApi } from '@onething/backend-next/extension'
import { BUILTIN_AGENT_NAMES, BUILTIN_AGENT_TEXTS, builtinAgents } from './agent-builtin-definitions.js'
import { AGENT_FILE_PATTERN, cardOf, parseAgentFile, withBuiltinClash, type AgentDefinition } from './agent-definition.js'
import { agentKindOf, selectAgent } from './agent-selection.js'
import { AGENT_SETTING, REFUSAL_TEXTS, SYSTEM_SETTING, agentSetting, rejectUnusable, systemSetting } from './agent-session-settings.js'
import { AGENT_SETTINGS_VERSION, agentSettingsSchema, migrateAgentSettings, type AgentSettings } from './agent-settings.js'

export const AGENT_SYSTEM_SEGMENT = 'agent'

const THREAD_REQUIRED_TOOLS = ['thread_done', 'thread_blocked'] as const

function withOcrIfNoVision(api: ExtensionApi, spaceId: string, model: ModelChoice, selection: readonly string[]): readonly string[] {
  if (api.tools.resolve(['ocr']).unknown.includes('ocr')) return selection
  if (api.models.info(model.providerId, model.modelId, { spaceId })?.inputs.image === true) return selection
  return api.tools.resolve(selection).tools.includes('ocr') ? selection : [...selection, 'ocr']
}

function rejectMissingThreadTools(definition: AgentDefinition, tools: readonly string[]): void {
  const missing = THREAD_REQUIRED_TOOLS.filter((id) => !tools.includes(id))
  if (missing.length === 0) return
  throw new ContractError('AGENT_THREAD_TOOLS_MISSING', `agent ${definition.name} 激活到 thread 那一格要调得到 ${THREAD_REQUIRED_TOOLS.join(' 与 ')}(线程靠它们在项目看板上报完成或卡住),它的工具挑选展开后缺 ${missing.join('、')};在 ${definition.file} 的 tools 里加 thread 集合`)
}

class AgentLibrary {
  private definitions = new Map<string, AgentDefinition>()
  private readonly watching = new Map<string, () => void>()

  constructor(private readonly api: ExtensionApi) {}

  dir(): string {
    return this.api.storage.dir('truth')
  }

  table(): ReadonlyMap<string, AgentDefinition> {
    return this.definitions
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
      const definition = withBuiltinClash(parseAgentFile(path, text), BUILTIN_AGENT_NAMES)
      next.set(definition.name, definition)
      if (!this.watching.has(path)) this.watching.set(path, this.api.files.watch(path, () => { void this.reload() }))
    }
    for (const [path, stop] of this.watching) {
      if (!files.some((file) => `${this.dir()}/${file}` === path)) { stop(); this.watching.delete(path) }
    }
    this.definitions = next
    this.api.sessions.invalidate()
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
    description: '决定每个会话用哪只 agent。agent 分五种,由会话的渠道、种类与有没有父定:渠道会话(channel 不为空,接聊天软件的那种,不论种类)→ channel,其余 chat 会话 → chat,不带父的 coding 会话 → coding,project 会话 → project,带父的 coding 会话(项目里的线程)→ thread。扩展内置五只缺省:chat(聊天规矩,工具挑选为空)、coding(编码规矩,工具挑 local 与 deliver 两个集合加 tools_load)、project(项目主聊天的规矩:是指挥台不是工人,动手就开线程,工具挑 project 集合、read、deliver 集合与 tools_load,不带 write / bash)、thread(编码规矩加线程规矩:做完 thread_done、做不下去或要人定就 thread_blocked,工具挑 local、thread、deliver 三个集合与 tools_load)、channel(聊天软件里的对话:问题自己答,要在项目里查东西或干活就用 project_send 转原话、转完说一句已转给谁、不编造项目的结果,没有读文件和跑命令的工具;工具只挑 projects 集合)。五只内置的指令原文各是扩展目录里一份 agent-<种类>.md(清单 texts),改了文件下一轮请求就是新字,不用重新打包。挑选里有 tools_load 的会话才能按需加载:没挑它的,加载过的按需工具不进面,MCP 这类按需工具的名字目录块也不出现。用户的 agent 写成文件 store/ext/agent/truth/<名字>.md:frontmatter 写 name / kind(chat、coding、project、thread、channel,逗号分开,不写 = 五种都能用;不认识的词记进卡片的 problems)/ provider / model / thinking(off、low、medium、high)/ skills(只列这几只 skill 给模型看,逗号分开)/ tools,正文是指令;权限与工作目录不能写在这里;tools 一行是挑选,集合名与工具 id 混写都行(经 api.tools.resolve 展开、去重、按 id 排序),挑了登记表里没有的不进面、卡片的 unknown 里列出来、日志一行;tools 里不写 tools_load 就不能按需加载(按需工具要么挑 tools_load,要么直接挑它们的集合钉成常驻);不写 tools = 沿用这一种内置那只的挑选;名字与五只内置之一相同的(比如 chat.md 不写 name),卡片的名字改用文件名(chat.md)、problems 记「与内置 agent 同名」,所以 list 里没有两张同名卡,它也激活不了。设置 agent.active(按空间分,每个空间一份;会话用它所在空间的那一份,agent.list / agent.activate 入参 spaceId 不给是 default)按 agent 种类五格 { chat, coding, project, thread, channel },null = 用内置那只(版本 1 的一个名字迁成 chat 与 coding 两格相同,版本 2 的两格照旧、project 与 thread 补 null,版本 3 的四格照旧,channel 补 null);agent.activate 拒有问题的定义(AGENT_INVALID)、kind 不含那一格的(AGENT_KIND_MISMATCH),以及激活到 thread 那一格但工具挑选展开后缺 thread_done 或 thread_blocked 的(AGENT_THREAD_TOOLS_MISSING,消息写明缺哪只、建议在 tools 里加 thread 集合)。按会话定出的种类取那一格:settings 变换把它的模型、思考等级、工具、skill 作为预设交给核心(会话自己填的优先),memory 变换在 system 最前面加一段指令;会话的设置多两格:agent(这个会话用哪只,写文件 agent 的名字或这种会话的内置那只)与 system(换掉指令那一段,项目说明与 skill 清单照旧);会话选的那只用不了就回到空间激活的那只,来源里写明;没有视觉的模型工具里补 ocr,按真正在用的模型判;激活的那只后来文件没了、有了问题或 kind 不再含这一格,回退内置那只并记一行日志。agent.list 先列五只内置(带指令原文)再列目录里的。已有文件改了自动重读,新加文件经 agent.reload。',
    storage: { kinds: ['truth'] },
    texts: Object.values(BUILTIN_AGENT_TEXTS),
    memory: { system: { [AGENT_SYSTEM_SEGMENT]: '对话规则' } },
    settings: { version: AGENT_SETTINGS_VERSION, scope: 'space', schema: agentSettingsSchema, migrate: migrateAgentSettings },
  },
  async activate(api) {
    const library = new AgentLibrary(api)
    await library.reload()
    api.onDispose(() => library.dispose())
    api.settings.onChange(() => api.sessions.invalidate())
    const unknownOf = (definition: AgentDefinition): readonly string[] => (definition.tools === null ? [] : api.tools.resolve(definition.tools).unknown)
    const pickFor = (identity: TaskIdentity, own: unknown) => {
      const kind = agentKindOf(identity)
      return { kind, pick: selectAgent({ kind, own: typeof own === 'string' ? own : null, active: api.settings.in(identity.spaceId).get<AgentSettings>().active, files: library.table(), builtins: builtinAgents(api.texts) }) }
    }
    api.sessions.registerSetting(agentSetting((name) => library.get(name)))
    api.sessions.registerSetting(systemSetting)
    api.stages.transform('settings', ({ identity, own, model }) => {
      const { kind, pick } = pickFor(identity, own[AGENT_SETTING])
      const { definition, refusedOwn, fallback } = pick
      if (fallback !== null) api.log.warn('active agent is not usable, using the next one', { kind, agent: fallback.name, reason: fallback.reason })
      const from = { kind: 'preset', label: `agent ${definition.name} 带的` }
      const modelOfAgent = { providerId: definition.providerId ?? model.providerId, modelId: definition.modelId ?? model.modelId }
      const presetsModel = definition.providerId !== null || definition.modelId !== null
      const inUse = own.model === undefined && presetsModel ? modelOfAgent : model
      return {
        presets: {
          [AGENT_SETTING]: {
            value: definition.name, from: pick.from === 'builtin' ? { kind: 'default', label: '缺省' } : { kind: 'space', label: '空间的缺省' },
            ...(refusedOwn === null ? {} : { insteadOfOwn: `会话自己填的 ${refusedOwn.name} 用不了:${REFUSAL_TEXTS[refusedOwn.reason]}` }),
          },
          tools: { value: withOcrIfNoVision(api, identity.spaceId, inUse, pick.tools), from },
          ...(presetsModel ? { model: { value: modelOfAgent, from } } : {}),
          ...(definition.thinking === null ? {} : { thinking: { value: definition.thinking, from } }),
          ...(definition.skills === null ? {} : { skills: { value: definition.skills, from } }),
        },
      }
    })
    api.stages.transform('memory', ({ identity, settings }) => {
      const own = settings.values[SYSTEM_SETTING]
      const text = typeof own === 'string' ? own : pickFor(identity, settings.values[AGENT_SETTING]).pick.definition.instructions
      return text.length === 0 ? {} : { system: [{ id: AGENT_SYSTEM_SEGMENT, text, order: -100 }] }
    })
    const cards = () => [...agentKindSchema.options.map((kind) => builtinAgents(api.texts)[kind]), ...library.list()].map((definition) => cardOf(definition, unknownOf(definition)))
    const routes = new Hono()
    routes.post('/api/agent/list', zValidator('json', agentContract.queries.list.input, invalidInput), (c) => {
      const settings = api.settings.in(c.req.valid('json').spaceId ?? DEFAULT_SPACE_ID)
      return c.json({ dir: library.dir(), active: settings.get<AgentSettings>().active, agents: cards() })
    })
    routes.post('/api/agent/activate', zValidator('json', agentContract.commands.activate.input, invalidInput), async (c) => {
      const { kind, name, spaceId } = c.req.valid('json')
      const settings = api.settings.in(spaceId ?? DEFAULT_SPACE_ID)
      const definition = name === null ? null : library.get(name)
      if (name !== null && definition === null) throw new ContractError('AGENT_NOT_FOUND', `目录里没有这个 agent:${name}(${library.dir()});要用这种会话的内置那只,name 传 null`)
      if (definition !== null) rejectUnusable(definition, kind)
      if (definition !== null && kind === 'thread') rejectMissingThreadTools(definition, api.tools.resolve(definition.tools ?? builtinAgents(api.texts).thread.tools).tools)
      await settings.patch({ active: { ...settings.get<AgentSettings>().active, [kind]: name } })
      return c.json({ active: settings.get<AgentSettings>().active })
    })
    routes.post('/api/agent/forSession', zValidator('json', agentContract.queries.forSession.input, invalidInput), async (c) => {
      const { identity, settings } = await api.sessions.task(c.req.valid('json').sessionId)
      const { kind, pick: { definition } } = pickFor(identity, settings.values[AGENT_SETTING])
      return c.json({ kind, name: definition.name, builtin: definition.file === null })
    })
    routes.post('/api/agent/reload', zValidator('json', agentContract.commands.reload.input, invalidInput), async (c) => {
      await library.reload()
      return c.json({ agents: cards() })
    })
    api.http.mount(routes, [agentContract])
  },
})
