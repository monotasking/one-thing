import os from 'node:os'
import path from 'node:path'
import { zValidator } from '@hono/zod-validator'
import { Hono } from 'hono'
import { ContractError } from '@onething/contract/contract-define'
import { skillsContract, type SkillTool } from '@onething/contract/skills'
import { READS_HANDLES_ONLY, type TaskSettings } from '@onething/contract/stages'
import { defineExtension, invalidInput, type ExtensionDefinition } from '@onething/backend-next/extension'
import { commandFieldOf } from './skills-command-name.js'
import { SKILL_COMMAND_TEXT, SkillCommands } from './skills-commands.js'
import { SKILLS_BUILTIN_SEGMENT, SKILLS_ONETHING_SEGMENT, SKILLS_PROJECT_SEGMENT, SKILLS_USER_SEGMENT, catalogSegments } from './skills-catalog-prompt.js'
import { SkillLibrary } from './skills-library.js'
import { SKILL_FILE, listingOf, type Skill, type SkillCatalog } from './skills-scan.js'
import { SkillSecrets, secretNamesOf } from './skills-secrets.js'
import { SKILLS_SEEN_RECORD, changeNotice, lastSeenOf, seenOf, skillChanges } from './skills-seen.js'
import { SKILLS_SETTINGS_VERSION, skillsSettingsSchema, type SkillsSettings } from './skills-settings.js'
import { ToolStatusNews, toolProblemsAt, toolStatusesOf, type ToolStatusSource } from './skills-tool-status.js'
import { SkillTrust } from './skills-trust.js'

const SKILLS_EXTENSION_ID = 'skills'
const SKILLS_CHANGES_BLOCK = 'skills'
const SKILLS_INTRO_TEXT = 'skills-catalog-intro.md'
const BUILTIN_SKILLS = [
  { name: 'tool-creator', text: 'skills-tool-creator.md', dirOf: (_storeRoot: string, ownDir: string) => ownDir },
  { name: 'extension-creator', text: 'skills-extension-creator.md', dirOf: (storeRoot: string) => extensionsDirIn(storeRoot) },
] as const
const PLACED_STORAGE = 'placed'
const DERIVED_STORAGE = 'derived'
const READ_TOOL = 'read'
const BASH_TOOL = 'bash'

function extensionsDirIn(storeRoot: string): string {
  return path.join(storeRoot, 'extensions')
}

export function createSkillsExtension(home: () => string, pathEnv: () => string = () => process.env.PATH ?? ''): ExtensionDefinition {
  return defineExtension({
    manifest: {
      id: SKILLS_EXTENSION_ID,
      name: 'Skill',
      version: '0.0.0',
      texts: [SKILLS_INTRO_TEXT, SKILL_COMMAND_TEXT, ...BUILTIN_SKILLS.map(({ text }) => text)],
      storage: { kinds: ['truth', PLACED_STORAGE, DERIVED_STORAGE] },
      description: 'skill 按 Agent Skills 开放规范(agentskills.io)加载。发现:自带的一层有 tool-creator(教模型造工具)与 extension-creator(教模型写外部扩展)两只,原文是这个目录里的 skills-<名字>.md,启动时写到 ext/skills/derived,只列给有 bash 的会话;onething 层扫 <store>/skills(启动时建好,工具可以直接读)与 <store>/extensions(扩展的文件夹里放一份 SKILL.md,同一个文件夹就又是扩展又是 skill 或工具;同名的以前者为准),用户层扫 ~/.agents/skills、~/.claude/skills,项目层扫 <工作目录>/.agents/skills、<工作目录>/.claude/skills;每个目录下直接含 SKILL.md 的子目录是一只,不往下递归。同一层先扫到的为准(.agents 先于 .claude,目录名按字典序),经符号链接指向同一份文件的只算一只;同名的项目层盖 onething 层,onething 层盖用户层,这几层都盖自带的。校验宽松:frontmatter 照 YAML 解析,解析不了就给含冒号却没加引号的值补上引号再解析一次;description 缺了或是空的、解析不了、读不到、文件超过 1MB 不加载,名字不合规范照样加载,都记进诊断与日志。系统提示里四段清单(自带的 order 48、onething 层 order 49、用户层 order 50、项目层 order 110,紧跟项目说明;每只给 name、description、SKILL.md 的绝对路径;前面一段英文用法,文字在 skills-catalog-intro.md),哪一段没有 skill 那段不出现,都没有时用法也不出现;只在工具面含 read 的会话上出现(清单声明 environment 排在 agent 之后)。清单随时最新:根目录这一层的增删与每份 SKILL.md 的改动经文件监听触发重扫,有变化就让会话的内存重算。变化的提醒:每个会话在账本里记自己看过的清单 ext/skills/seen { skills: { <名字>: { path, hash } } }(hash 是 SKILL.md 的 sha256 前 16 位),轮开始时和它比,有增删改就在这一轮的环境块里放一次性块 skills,每行一只「added|modified|removed <名字> <路径>」,只说哪只变了不说改了什么;没有记录的会话第一轮只记不提醒;变了的那只有诊断的,原因跟在下一行。同一轮里就告诉模型:有 bash 的会话,轮开始时记下 onething 层每只的状态,一次工具调用的入参提到这两个目录时,调用结束后重扫这一层,状态和上次说的不同就写在这次调用的结果末尾(登记成命令了、没写 onething-command、在设置里关着、或者没登记上与没加载的原因)。会话的设置多一格 skills(名字的数组):只把这几只列给模型看,没填就看 agent 带不带、都没有就全列;只管列不列,不拦模型自己去读那份文件,从清单里去掉或加回来也按变化提醒一次。只有 onething 层的 skill 能当工具:在 frontmatter 的 metadata 里写了 onething-command(程序的路径,相对 SKILL.md 所在目录)就登记一个与 skill 同名的命令,有 bash 的会话在清单里多看到一行 <command>,在 bash 里直接叫。命令就地起程序(没有可执行权限的看第一行 #!),实时输出、管道、标准输入、停止都是 bash 原有的;环境变量 ONETHING_TOOL_DATA 给它一个自己的数据目录(ext/skills/truth/<名字>-<目录指纹>)。第一次跑弹卡(效果 skill_run),选「以后自动」记的是目录加内容指纹,目录里任何文件变了就重新问(不算点开头的目录、node_modules、__pycache__;超过 500 个文件或 20MB、或有指向目录的符号链接的不提供这个选项)。要用密钥的在 metadata 里写 onething-secrets(环境变量名,空格分开),值在设置里填,存进加密的凭证池(密文名是「skill 目录的真实路径#密钥名」),放行之后才放进程序的环境变量;没填或凭证池锁着就不跑,告诉模型请用户去填。名字和 shell 自带的或 PATH 上已有的命令相同、路径指到目录外、密钥名不能当环境变量名的不登记,记进诊断,仍是普通 skill。用户层与项目层的写了这个字段也不登记。项目层盖掉 onething 层同名的时候,那个项目里也没有那个命令。设置 skills 那一节全局一份(scope global):{ disabled, trusted },关掉的 onething 层、用户层与自带的 skill 的名字,对所有会话与 agent 都不列,会话或 agent 点了名的也不列;不管项目层,项目层同名的照常列;文件不动,新装的缺省列。契约 skills:list 查询、refresh、setEnabled、setSecret、clearSecret 与 setAuto 命令。不做:首次信任、@ 点名、压缩时保留正文、allowed-tools 生效。',
      settings: { version: SKILLS_SETTINGS_VERSION, scope: 'global', schema: skillsSettingsSchema },
      stages: { memory: { after: ['agent'] } },
      memory: {
        system: { [SKILLS_BUILTIN_SEGMENT]: '随 onething 自带的 skill 清单', [SKILLS_ONETHING_SEGMENT]: 'onething 的 skill 清单', [SKILLS_USER_SEGMENT]: '用户 skill 清单', [SKILLS_PROJECT_SEGMENT]: '项目 skill 清单' },
        turn: { [SKILLS_CHANGES_BLOCK]: 'skill 变化' },
      },
    },
    async activate(api) {
      const ownDir = await api.storage.ensureDir(PLACED_STORAGE)
      const ownDirs = [ownDir, extensionsDirIn(api.backend.storeRoot)]
      api.permissions.openStorageForReading(PLACED_STORAGE)
      for (const { name, text, dirOf } of BUILTIN_SKILLS) {
        await api.storage.writeText(DERIVED_STORAGE, path.join(name, SKILL_FILE), `${api.texts.get(text, { dir: dirOf(api.backend.storeRoot, ownDir) })}\n`)
      }
      const builtinDir = await api.storage.ensureDir(DERIVED_STORAGE)
      api.permissions.openStorageForReading(DERIVED_STORAGE)
      const library = new SkillLibrary({ files: api.files, ownDirs, builtinDir, home: home(), log: api.log, onChange: () => {
        api.sessions.invalidate()
        void syncCommands()
      } })
      api.onDispose(() => library.close())
      const disabled = (): ReadonlySet<string> => new Set(api.settings.get<SkillsSettings>().disabled)
      const secrets = new SkillSecrets(api.secrets)
      const trust = new SkillTrust(api)
      const commands = new SkillCommands({
        api,
        secrets,
        trust,
        pathEnv,
        visibleTo: async (sessionId) => pickedCatalog((await api.sessions.task(sessionId)).settings).own,
        onChange: () => api.sessions.invalidate(),
      })
      const syncCommands = (): Promise<void> => commands.sync(library.catalog(null).ownScanned.filter((skill) => !disabled().has(skill.name)))
      const tools = (catalog: SkillCatalog) => catalog.ownScanned.filter((skill) => commandFieldOf(skill) !== null)
      const toolOf = async (skill: Skill): Promise<SkillTool> => ({ auto: await trust.stateOf(path.dirname(skill.realLocation)), secrets: await secrets.states(skill) })
      const listing = async (workdir: string | null) => {
        const catalog = library.catalog(workdir)
        const states = await Promise.all(tools(catalog).map(async (skill) => [skill, await toolOf(skill)] as const))
        return listingOf(catalog, disabled(), commands, new Map(states))
      }
      const toolNamed = async (name: string): Promise<Skill> => {
        await library.ready(null)
        const found = tools(library.catalog(null)).find((skill) => skill.name === name)
        if (found === undefined) throw new ContractError('SKILL_NOT_FOUND', `onething 层没有这只工具:${name}`)
        return found
      }
      const toolWithSecret = async (name: string, secret: string): Promise<Skill> => {
        const skill = await toolNamed(name)
        if (!secretNamesOf(skill).includes(secret)) throw new ContractError('SKILL_SECRET_UNKNOWN', `${name} 没有声明要用 ${secret}`)
        return skill
      }
      api.settings.onChange(() => {
        api.sessions.invalidate()
        void syncCommands()
      })
      const shown = ({ tools, flags }: TaskSettings): boolean => tools.includes(READ_TOOL) && flags[READS_HANDLES_ONLY] !== true
      const pickedCatalog = ({ workdir, values, tools }: TaskSettings): SkillCatalog => {
        const catalog = withOnly(withoutDisabled(library.catalog(workdir), disabled()), values[SKILLS_EXTENSION_ID])
        return tools.includes(BASH_TOOL) ? catalog : { ...catalog, builtin: [] }
      }
      const statusSource = (): ToolStatusSource => ({ catalog: library.catalog(null), commands, texts: api.texts })
      const news = new ToolStatusNews(ownDirs)
      const seenNow = async (settings: TaskSettings) => {
        await library.ready(settings.workdir)
        return seenOf(pickedCatalog(settings))
      }
      api.sessions.registerSetting<readonly string[]>({
        key: SKILLS_EXTENSION_ID,
        label: 'skill',
        keptByFork: true,
        contributable: true,
        check: async (value, { workdir }) => {
          const names = skillNames(value)
          await library.ready(workdir)
          const { own, user, builtin, project } = library.catalog(workdir)
          const known = new Set([...own, ...user, ...builtin, ...project].map((skill) => skill.name))
          const unknown = names.filter((name) => !known.has(name))
          if (unknown.length > 0) throw new ContractError('SETTING_INVALID', `没有这些 skill:${unknown.join('、')};有哪些看 skills.list`)
          return names
        },
        summary: (names) => (names.length === 0 ? '一只都不列' : names.join('、')),
      })
      api.stages.transform('memory', ({ settings }) => {
        if (!shown(settings)) return {}
        if (settings.workdir !== null) library.track(settings.workdir)
        const catalog = pickedCatalog(settings)
        const hasCommand = (skill: Skill): boolean => settings.tools.includes(BASH_TOOL) && commands.has(skill)
        const intro = [api.texts.get(SKILLS_INTRO_TEXT), ...(catalog.own.some(hasCommand) ? [api.texts.section(SKILL_COMMAND_TEXT, 'intro')] : [])].join('\n')
        return { system: catalogSegments(catalog, intro, hasCommand) }
      })
      api.stages.transform('turnSetup', async (setup) => {
        if (!shown(setup.task.settings)) return {}
        const before = lastSeenOf(setup.task.ext[SKILLS_EXTENSION_ID])
        if (before === null) return {}
        const changes = skillChanges(before, await seenNow(setup.task.settings))
        return changes.length === 0 ? {} : { promptEphemeral: [{ key: SKILLS_CHANGES_BLOCK, text: changeNotice(changes, (location) => toolProblemsAt(location, statusSource())) }] }
      })
      api.stages.observe('turnSetup', async ({ sessionId, task }) => {
        if (!task.settings.tools.includes(BASH_TOOL)) return
        await library.ready(null)
        await commands.settled()
        news.begin(sessionId, toolStatusesOf(statusSource()))
      })
      api.stages.observe('settle', (_, { sessionId }) => { news.end(sessionId) })
      api.stages.transform('toolCall.after', async ({ args }, { sessionId }) => {
        if (!news.concerns(args)) return {}
        await library.rescanOwn()
        await syncCommands()
        const text = news.since(sessionId, toolStatusesOf(statusSource()))
        return text === '' ? {} : { notes: [text] }
      })
      api.stages.observe('turnSetup', async (setup) => {
        if (!shown(setup.task.settings)) return
        const before = lastSeenOf(setup.task.ext[SKILLS_EXTENSION_ID])
        const now = await seenNow(setup.task.settings)
        if (before !== null && skillChanges(before, now).length === 0) return
        await api.ledger.append(setup.sessionId, { type: SKILLS_SEEN_RECORD, data: { skills: now } })
      })
      await library.start()
      await commands.settled()
      const routes = new Hono()
      routes.post('/api/skills/list', zValidator('json', skillsContract.queries.list.input, invalidInput), async (c) => {
        const workdir = c.req.valid('json').workdir ?? null
        await library.ready(workdir)
        await commands.settled()
        return c.json(await listing(workdir))
      })
      routes.post('/api/skills/refresh', zValidator('json', skillsContract.commands.refresh.input, invalidInput), async (c) => {
        const workdir = c.req.valid('json').workdir ?? null
        await library.refresh(workdir)
        await syncCommands()
        return c.json(await listing(workdir))
      })
      const lastSwitch = { done: Promise.resolve() }
      routes.post('/api/skills/setEnabled', zValidator('json', skillsContract.commands.setEnabled.input, invalidInput), async (c) => {
        const { names, enabled } = c.req.valid('json')
        const switched = lastSwitch.done.then(async () => {
          await library.ready(null)
          const known = new Set(library.catalog(null).switchable.map((skill) => skill.name))
          const unknown = enabled ? [] : names.filter((name) => !known.has(name))
          if (unknown.length > 0) throw new ContractError('SKILL_NOT_FOUND', `onething 层、用户层与自带的里没有这些 skill:${unknown.join('、')};有哪些看 skills.list`)
          const next = new Set(disabled())
          for (const name of names) {
            if (enabled) next.delete(name)
            else next.add(name)
          }
          await api.settings.patch({ disabled: [...next].sort() })
        })
        lastSwitch.done = switched.catch(() => undefined)
        await switched
        await commands.settled()
        return c.json(await listing(null))
      })
      routes.post('/api/skills/setSecret', zValidator('json', skillsContract.commands.setSecret.input, invalidInput), async (c) => {
        const { skill, name, value } = c.req.valid('json')
        await secrets.set(await toolWithSecret(skill, name), name, value)
        return c.json(await listing(null))
      })
      routes.post('/api/skills/clearSecret', zValidator('json', skillsContract.commands.clearSecret.input, invalidInput), async (c) => {
        const { skill, name } = c.req.valid('json')
        await secrets.clear(await toolWithSecret(skill, name), name)
        return c.json(await listing(null))
      })
      routes.post('/api/skills/setAuto', zValidator('json', skillsContract.commands.setAuto.input, invalidInput), async (c) => {
        const { skill, auto } = c.req.valid('json')
        const dir = path.dirname((await toolNamed(skill)).realLocation)
        if (!auto) await trust.revoke(dir)
        else {
          const fingerprint = await trust.fingerprint(dir)
          if (fingerprint === null) throw new ContractError('SKILL_NOT_TRUSTABLE', `${skill} 的目录里文件太多,或者有指向目录的符号链接,不能自动运行`)
          await trust.allow(dir, fingerprint)
        }
        return c.json(await listing(null))
      })
      api.http.mount(routes, [skillsContract])
    },
  })
}

function withoutDisabled(catalog: SkillCatalog, disabled: ReadonlySet<string>): SkillCatalog {
  const enabled = (skill: Skill): boolean => !disabled.has(skill.name)
  return { ...catalog, own: catalog.own.filter(enabled), user: catalog.user.filter(enabled), builtin: catalog.builtin.filter(enabled) }
}

function withOnly(catalog: SkillCatalog, picked: unknown): SkillCatalog {
  if (!Array.isArray(picked)) return catalog
  const names = new Set<unknown>(picked)
  const wanted = (skill: Skill): boolean => names.has(skill.name)
  return { ...catalog, own: catalog.own.filter(wanted), user: catalog.user.filter(wanted), builtin: catalog.builtin.filter(wanted), project: catalog.project.filter(wanted) }
}

function skillNames(value: unknown): readonly string[] {
  if (Array.isArray(value) && value.every((name) => typeof name === 'string' && name.length > 0)) return [...new Set(value as string[])]
  throw new ContractError('SETTING_INVALID', 'skills 要给一个 skill 名字的数组,空数组是一只都不列')
}

export const skillsExtension = createSkillsExtension(() => os.homedir())
