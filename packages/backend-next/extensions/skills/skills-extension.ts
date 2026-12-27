import os from 'node:os'
import { zValidator } from '@hono/zod-validator'
import { Hono } from 'hono'
import { ContractError } from '@onething/contract/contract-define'
import { skillsContract } from '@onething/contract/skills'
import { READS_HANDLES_ONLY, type TaskSettings } from '@onething/contract/stages'
import { defineExtension, invalidInput, type ExtensionDefinition } from '@onething/backend-next/extension'
import { SKILL_COMMAND_TEXT, SkillCommands } from './skills-commands.js'
import { SKILLS_ONETHING_SEGMENT, SKILLS_PROJECT_SEGMENT, SKILLS_USER_SEGMENT, catalogSegments } from './skills-catalog-prompt.js'
import { SkillLibrary } from './skills-library.js'
import { listingOf, type Skill, type SkillCatalog } from './skills-scan.js'
import { SKILLS_SEEN_RECORD, changeNotice, lastSeenOf, seenOf, skillChanges } from './skills-seen.js'
import { SKILLS_SETTINGS_VERSION, skillsSettingsSchema, type SkillsSettings } from './skills-settings.js'

const SKILLS_EXTENSION_ID = 'skills'
const SKILLS_CHANGES_BLOCK = 'skills'
const SKILLS_INTRO_TEXT = 'skills-catalog-intro.md'
const PLACED_STORAGE = 'placed'
const READ_TOOL = 'read'
const BASH_TOOL = 'bash'

export function createSkillsExtension(home: () => string, pathEnv: () => string = () => process.env.PATH ?? ''): ExtensionDefinition {
  return defineExtension({
    manifest: {
      id: SKILLS_EXTENSION_ID,
      name: 'Skill',
      version: '0.0.0',
      texts: [SKILLS_INTRO_TEXT, SKILL_COMMAND_TEXT],
      storage: { kinds: ['truth', PLACED_STORAGE] },
      description: 'skill 按 Agent Skills 开放规范(agentskills.io)加载。发现:onething 层扫 <store>/skills(启动时建好,工具可以直接读),用户层扫 ~/.agents/skills、~/.claude/skills,项目层扫 <工作目录>/.agents/skills、<工作目录>/.claude/skills;每个目录下直接含 SKILL.md 的子目录是一只,不往下递归。同一层先扫到的为准(.agents 先于 .claude,目录名按字典序),经符号链接指向同一份文件的只算一只;同名的项目层盖 onething 层,onething 层盖用户层。校验宽松:frontmatter 照 YAML 解析,解析不了就给含冒号却没加引号的值补上引号再解析一次;description 缺了或是空的、解析不了、读不到、文件超过 1MB 不加载,名字不合规范照样加载,都记进诊断与日志。系统提示里三段清单(onething 层 order 49、用户层 order 50、项目层 order 110,紧跟项目说明;每只给 name、description、SKILL.md 的绝对路径;前面一段英文用法,文字在 skills-catalog-intro.md),哪一段没有 skill 那段不出现,都没有时用法也不出现;只在工具面含 read 的会话上出现(清单声明 environment 排在 agent 之后)。清单随时最新:根目录这一层的增删与每份 SKILL.md 的改动经文件监听触发重扫,有变化就让会话的内存重算。变化的提醒:每个会话在账本里记自己看过的清单 ext/skills/seen { skills: { <名字>: { path, hash } } }(hash 是 SKILL.md 的 sha256 前 16 位),轮开始时和它比,有增删改就在这一轮的环境块里放一次性块 skills,每行一只「added|modified|removed <名字> <路径>」,只说哪只变了不说改了什么;没有记录的会话第一轮只记不提醒。会话的设置多一格 skills(名字的数组):只把这几只列给模型看,没填就看 agent 带不带、都没有就全列;只管列不列,不拦模型自己去读那份文件,从清单里去掉或加回来也按变化提醒一次。只有 onething 层的 skill 能当工具:在 frontmatter 的 metadata 里写了 onething-command(程序的路径,相对 SKILL.md 所在目录)就登记一个与 skill 同名的命令,有 bash 的会话在清单里多看到一行 <command>,在 bash 里直接叫。命令就地起程序(没有可执行权限的看第一行 #!),实时输出、管道、标准输入、停止都是 bash 原有的;环境变量 ONETHING_TOOL_DATA 给它一个自己的数据目录(ext/skills/truth/<名字>-<目录指纹>)。第一次跑弹卡(效果 skill_run),选「以后自动」记的是目录加内容指纹,目录里任何文件变了就重新问(不算点开头的目录、node_modules、__pycache__;超过 500 个文件或 20MB、或有指向目录的符号链接的不提供这个选项)。名字和 shell 自带的或 PATH 上已有的命令相同、路径指到目录外的不登记,记进诊断,仍是普通 skill。用户层与项目层的写了这个字段也不登记。项目层盖掉 onething 层同名的时候,那个项目里也没有那个命令。设置 skills 那一节全局一份(scope global):{ disabled, trusted },关掉的 onething 层与用户层 skill 的名字,对所有会话与 agent 都不列,会话或 agent 点了名的也不列;不管项目层,项目层同名的照常列;文件不动,新装的缺省列。契约 skills:list 查询、refresh 与 setEnabled 命令。不做:首次信任、@ 点名、压缩时保留正文、allowed-tools 生效。',
      settings: { version: SKILLS_SETTINGS_VERSION, scope: 'global', schema: skillsSettingsSchema },
      stages: { memory: { after: ['agent'] } },
      memory: {
        system: { [SKILLS_ONETHING_SEGMENT]: 'onething 的 skill 清单', [SKILLS_USER_SEGMENT]: '用户 skill 清单', [SKILLS_PROJECT_SEGMENT]: '项目 skill 清单' },
        turn: { [SKILLS_CHANGES_BLOCK]: 'skill 变化' },
      },
    },
    async activate(api) {
      const ownDir = await api.storage.ensureDir(PLACED_STORAGE)
      api.permissions.openStorageForReading(PLACED_STORAGE)
      const library = new SkillLibrary({ files: api.files, ownDir, home: home(), log: api.log, onChange: () => {
        api.sessions.invalidate()
        void syncCommands()
      } })
      api.onDispose(() => library.close())
      const disabled = (): ReadonlySet<string> => new Set(api.settings.get<SkillsSettings>().disabled)
      const commands = new SkillCommands({
        api,
        pathEnv,
        visibleTo: async (sessionId) => pickedCatalog((await api.sessions.task(sessionId)).settings).own,
        onChange: () => api.sessions.invalidate(),
      })
      const syncCommands = (): Promise<void> => commands.sync(library.catalog(null).ownScanned.filter((skill) => !disabled().has(skill.name)))
      const listing = (workdir: string | null) => listingOf(library.catalog(workdir), disabled(), commands)
      api.settings.onChange(() => {
        api.sessions.invalidate()
        void syncCommands()
      })
      const shown = ({ tools, flags }: TaskSettings): boolean => tools.includes(READ_TOOL) && flags[READS_HANDLES_ONLY] !== true
      const pickedCatalog = ({ workdir, values }: TaskSettings): SkillCatalog => withOnly(withoutDisabled(library.catalog(workdir), disabled()), values[SKILLS_EXTENSION_ID])
      const seenNow = async (settings: TaskSettings) => {
        await library.ready(settings.workdir)
        return seenOf(pickedCatalog(settings))
      }
      api.sessions.registerSetting<readonly string[]>({
        key: SKILLS_EXTENSION_ID,
        label: 'skill',
        keptByFork: true,
        check: async (value, { workdir }) => {
          const names = skillNames(value)
          await library.ready(workdir)
          const { own, user, project } = library.catalog(workdir)
          const known = new Set([...own, ...user, ...project].map((skill) => skill.name))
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
        return changes.length === 0 ? {} : { promptEphemeral: [{ key: SKILLS_CHANGES_BLOCK, text: changeNotice(changes) }] }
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
        return c.json(listing(workdir))
      })
      routes.post('/api/skills/refresh', zValidator('json', skillsContract.commands.refresh.input, invalidInput), async (c) => {
        const workdir = c.req.valid('json').workdir ?? null
        await library.refresh(workdir)
        await syncCommands()
        return c.json(listing(workdir))
      })
      const lastSwitch = { done: Promise.resolve() }
      routes.post('/api/skills/setEnabled', zValidator('json', skillsContract.commands.setEnabled.input, invalidInput), async (c) => {
        const { names, enabled } = c.req.valid('json')
        const switched = lastSwitch.done.then(async () => {
          await library.ready(null)
          const known = new Set(library.catalog(null).switchable.map((skill) => skill.name))
          const unknown = enabled ? [] : names.filter((name) => !known.has(name))
          if (unknown.length > 0) throw new ContractError('SKILL_NOT_FOUND', `onething 层与用户层没有这些 skill:${unknown.join('、')};有哪些看 skills.list`)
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
        return c.json(listing(null))
      })
      api.http.mount(routes, [skillsContract])
    },
  })
}

function withoutDisabled(catalog: SkillCatalog, disabled: ReadonlySet<string>): SkillCatalog {
  const enabled = (skill: Skill): boolean => !disabled.has(skill.name)
  return { ...catalog, own: catalog.own.filter(enabled), user: catalog.user.filter(enabled) }
}

function withOnly(catalog: SkillCatalog, picked: unknown): SkillCatalog {
  if (!Array.isArray(picked)) return catalog
  const names = new Set<unknown>(picked)
  const wanted = (skill: Skill): boolean => names.has(skill.name)
  return { ...catalog, own: catalog.own.filter(wanted), user: catalog.user.filter(wanted), project: catalog.project.filter(wanted) }
}

function skillNames(value: unknown): readonly string[] {
  if (Array.isArray(value) && value.every((name) => typeof name === 'string' && name.length > 0)) return [...new Set(value as string[])]
  throw new ContractError('SETTING_INVALID', 'skills 要给一个 skill 名字的数组,空数组是一只都不列')
}

export const skillsExtension = createSkillsExtension(() => os.homedir())
