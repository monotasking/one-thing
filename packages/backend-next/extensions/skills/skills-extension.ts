import os from 'node:os'
import { zValidator } from '@hono/zod-validator'
import { Hono } from 'hono'
import { skillsContract } from '@onething/contract/skills'
import type { SessionEnvironment } from '@onething/contract/stages'
import { defineExtension, invalidInput, type ExtensionDefinition } from '@onething/backend-next/extension'
import { SKILLS_PROJECT_SEGMENT, SKILLS_USER_SEGMENT, catalogSegments } from './skills-catalog-prompt.js'
import { SkillLibrary } from './skills-library.js'
import { listingOf } from './skills-scan.js'
import { SKILLS_SEEN_RECORD, changeNotice, lastSeenOf, seenOf, skillChanges } from './skills-seen.js'

const SKILLS_EXTENSION_ID = 'skills'
const SKILLS_CHANGES_BLOCK = 'skills'
const SKILLS_INTRO_TEXT = 'skills-catalog-intro.md'
const READ_TOOL = 'read'

export function createSkillsExtension(home: () => string): ExtensionDefinition {
  return defineExtension({
    manifest: {
      id: SKILLS_EXTENSION_ID,
      name: 'Skill',
      version: '0.0.0',
      texts: [SKILLS_INTRO_TEXT],
      description: 'skill 按 Agent Skills 开放规范(agentskills.io)加载。发现:用户层扫 ~/.agents/skills、~/.claude/skills,项目层扫 <工作目录>/.agents/skills、<工作目录>/.claude/skills;每个目录下直接含 SKILL.md 的子目录是一只,不往下递归。同一层先扫到的为准(.agents 先于 .claude,目录名按字典序),经符号链接指向同一份文件的只算一只;项目层盖掉用户层同名的。校验宽松:frontmatter 照 YAML 解析,解析不了就给含冒号却没加引号的值补上引号再解析一次;description 缺了或是空的、解析不了、读不到、文件超过 1MB 不加载,名字不合规范照样加载,都记进诊断与日志。系统提示里两段清单(用户层 order 50、项目层 order 110,紧跟项目说明;每只给 name、description、SKILL.md 的绝对路径;前面一段英文用法,文字在 skills-catalog-intro.md),哪一段没有 skill 那段不出现,两段都没有时用法也不出现;只在工具面含 read 的会话上出现(清单声明 environment 排在 agent 之后)。清单随时最新:根目录这一层的增删与每份 SKILL.md 的改动经文件监听触发重扫,有变化就让环境重算。变化的提醒:每个会话在账本里记自己看过的清单 ext/skills/seen { skills: { <名字>: { path, hash } } }(hash 是 SKILL.md 的 sha256 前 16 位),轮开始时和它比,有增删改就在这一轮的环境块里放一次性块 skills,每行一只「added|modified|removed <名字> <路径>」,只说哪只变了不说改了什么;没有记录的会话第一轮只记不提醒。契约 skills:list 查询、refresh 命令。不做:首次信任、@ 点名、压缩时保留正文、agent 裁清单、allowed-tools 生效。',
      stages: { environment: { after: ['agent'] } },
      environment: {
        system: { [SKILLS_USER_SEGMENT]: '用户 skill 清单', [SKILLS_PROJECT_SEGMENT]: '项目 skill 清单' },
        turn: { [SKILLS_CHANGES_BLOCK]: 'skill 变化' },
      },
    },
    async activate(api) {
      const library = new SkillLibrary({ files: api.files, home: home(), log: api.log, onChange: () => api.environment.invalidate() })
      api.onDispose(() => library.close())
      const shown = (environment: Readonly<SessionEnvironment>): boolean => environment.tools.includes(READ_TOOL)
      const seenNow = async (environment: Readonly<SessionEnvironment>) => {
        await library.ready(environment.workdir)
        return seenOf(library.catalog(environment.workdir))
      }
      api.stages.transform('environment', (environment) => {
        if (!shown(environment)) return {}
        if (environment.workdir !== null) library.track(environment.workdir)
        return { promptSystem: catalogSegments(library.catalog(environment.workdir), api.texts.get(SKILLS_INTRO_TEXT)) }
      })
      api.stages.transform('turnSetup', async (setup) => {
        if (!shown(setup.environment)) return {}
        const before = lastSeenOf(setup.environment.ext[SKILLS_EXTENSION_ID])
        if (before === null) return {}
        const changes = skillChanges(before, await seenNow(setup.environment))
        return changes.length === 0 ? {} : { promptEphemeral: [{ key: SKILLS_CHANGES_BLOCK, text: changeNotice(changes) }] }
      })
      api.stages.observe('turnSetup', async (setup) => {
        if (!shown(setup.environment)) return
        const before = lastSeenOf(setup.environment.ext[SKILLS_EXTENSION_ID])
        const now = await seenNow(setup.environment)
        if (before !== null && skillChanges(before, now).length === 0) return
        await api.ledger.append(setup.sessionId, { type: SKILLS_SEEN_RECORD, data: { skills: now } })
      })
      await library.start()
      const routes = new Hono()
      routes.post('/api/skills/list', zValidator('json', skillsContract.queries.list.input, invalidInput), async (c) => {
        const workdir = c.req.valid('json').workdir ?? null
        await library.ready(workdir)
        return c.json(listingOf(library.catalog(workdir)))
      })
      routes.post('/api/skills/refresh', zValidator('json', skillsContract.commands.refresh.input, invalidInput), async (c) => {
        const workdir = c.req.valid('json').workdir ?? null
        await library.refresh(workdir)
        return c.json(listingOf(library.catalog(workdir)))
      })
      api.http.mount(routes, [skillsContract])
    },
  })
}

export const skillsExtension = createSkillsExtension(() => os.homedir())
