import { promises as fs } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { Client, Transport } from '@onething/client-next/client-next'
import { skillsContract, type SkillsListing } from '@onething/contract/skills'
import { buildWorld, type World } from '../../../session/__tests__/session-world.js'
import { createSkillsExtension } from '../skills-extension.js'

let world: World
let home: string
beforeEach(async () => {
  home = await fs.mkdtemp(path.join(os.tmpdir(), 'onething-skills-home-'))
  world = await buildWorld({ extensions: [createSkillsExtension(() => home)], http: true })
})
afterEach(async () => {
  await world.dispose()
  await fs.rm(home, { recursive: true, force: true })
})

const skillsApi = () => new Client(new Transport({ baseUrl: world.address!.baseUrl, token: world.address!.token })).of(skillsContract)
const placed = ({ skills }: SkillsListing) => skills.filter((skill) => skill.scope !== 'builtin')
const INTRO = "Skills are written procedures for specific tasks. When a task matches a skill's description, read its SKILL.md with the read tool before acting, and follow it. Relative paths inside a skill are relative to the directory of its SKILL.md."

async function writeSkill(root: string, dir: string, frontmatter: string): Promise<string> {
  const file = path.join(root, dir, 'SKILL.md')
  await fs.mkdir(path.dirname(file), { recursive: true })
  await fs.writeFile(file, `---\n${frontmatter}\n---\nDo the thing.\n`)
  return file
}

const entry = (name: string, description: string, location: string): string =>
  `  <skill>\n    <name>${name}</name>\n    <description>${description}</description>\n    <location>${location}</location>\n  </skill>`

async function waitFor(condition: () => boolean | Promise<boolean>): Promise<void> {
  for (let attempt = 0; attempt < 200; attempt++) {
    if (await condition()) return
    await new Promise((resolve) => setTimeout(resolve, 25))
  }
  throw new Error('等不到条件成立')
}

describe('skills 扩展', () => {
  it('会话自己挑 skill:清单只列挑中的,空数组一只都不列,清掉又全列;没有的名字拒', async () => {
    const root = path.join(world.workdir, '.agents', 'skills')
    await writeSkill(root, 'alpha', 'name: alpha\ndescription: A.')
    await writeSkill(root, 'beta', 'name: beta\ndescription: B.')
    await skillsApi().commands.refresh({ workdir: world.workdir })
    const session = await world.sessions.create({ workdir: world.workdir, settings: { skills: ['beta'] } })
    const listed = (): string[] => [...session.task().memory.system.map((segment) => segment.text).join('\n').matchAll(/<name>(\w+)<\/name>/g)].map((match) => match[1])
    expect(listed()).toEqual(['beta'])
    await session.configure({ set: { skills: [] } })
    expect(listed()).toEqual([])
    await session.configure({ clear: ['skills'] })
    expect(listed()).toEqual(['alpha', 'beta'])
    await expect(session.configure({ set: { skills: ['nope'] } })).rejects.toMatchObject({ code: 'SETTING_INVALID' })
  })

  it('两段清单进系统提示:用户层 .agents 先于 .claude、同名用先扫到的、经符号链接指向同一份的只算一只;项目层盖掉用户层同名的;用法只出现一次;list 答每只与诊断', async () => {
    const userAgents = path.join(home, '.agents', 'skills')
    const userClaude = path.join(home, '.claude', 'skills')
    const projectAgents = path.join(world.workdir, '.agents', 'skills')
    const alpha = await writeSkill(userAgents, 'alpha', 'name: alpha\ndescription: Use when alpha & <beta> things happen.')
    const alphaCopy = await writeSkill(userClaude, 'alpha', 'name: alpha\ndescription: Another alpha.')
    await fs.symlink(path.join(userAgents, 'alpha'), path.join(userClaude, 'zeta'))
    const userBeta = await writeSkill(userClaude, 'beta', 'name: beta\ndescription: User beta.')
    const broken = await writeSkill(userAgents, 'broken', 'name: broken')
    await fs.mkdir(path.join(userAgents, 'empty'), { recursive: true })
    await fs.writeFile(path.join(userAgents, 'notes.txt'), 'not a skill')
    const projectBeta = await writeSkill(projectAgents, 'beta', 'name: beta\ndescription: Project beta.')
    const gamma = await writeSkill(projectAgents, 'gamma', 'description: Use when: gamma.')
    const listing = await skillsApi().commands.refresh({ workdir: world.workdir })
    expect(placed(listing).map((skill) => [skill.scope, skill.name, skill.location, skill.shadowed])).toEqual([
      ['user', 'alpha', alpha, false],
      ['user', 'beta', userBeta, true],
      ['project', 'beta', projectBeta, false],
      ['project', 'gamma', gamma, false],
    ])
    expect(listing.problems.map((problem) => [problem.location, problem.level])).toEqual([
      [broken, 'error'],
      [alphaCopy, 'warning'],
      [gamma, 'warning'],
      [userBeta, 'warning'],
    ])
    const session = await world.sessions.create({ workdir: world.workdir })
    await session.send({ text: '一' })
    await session.idle()
    const system = world.fake.requests[0].system
    const user = `<available_skills scope="user">\n${entry('alpha', 'Use when alpha &amp; &lt;beta&gt; things happen.', alpha)}\n</available_skills>`
    const project = `<available_skills scope="project">\n${entry('beta', 'Project beta.', projectBeta)}\n${entry('gamma', 'Use when: gamma.', gamma)}\n</available_skills>`
    expect(system.endsWith(`\n\n${user}\n\n${project}`)).toBe(true)
    expect(system.split(INTRO)).toHaveLength(2)
  }, 30_000)

  it('只有项目层时用法跟着项目段;一只都没有时两段与用法都不出现', async () => {
    const chat = await world.sessions.create({ settings: { tools: ['read'] } })
    await chat.send({ text: '一' })
    await chat.idle()
    expect(world.fake.requests[0].system).not.toContain('available_skills')
    expect(world.fake.requests[0].system).not.toContain(INTRO)
    const gamma = await writeSkill(path.join(world.workdir, '.claude', 'skills'), 'gamma', 'name: gamma\ndescription: Gamma.')
    await skillsApi().commands.refresh({ workdir: world.workdir })
    const session = await world.sessions.create({ workdir: world.workdir, settings: { tools: ['read'] } })
    await session.send({ text: '二' })
    await session.idle()
    expect(world.fake.requests[1].system.endsWith(`\n\n${INTRO}\n<available_skills scope="project">\n${entry('gamma', 'Gamma.', gamma)}\n</available_skills>`)).toBe(true)
  }, 30_000)

  it('文件一变清单就跟着变;下一轮的环境块用英文说哪只增、改、删和路径,不说改了什么,只说一次;新会话第一轮只记起点不提醒', async () => {
    const userAgents = path.join(home, '.agents', 'skills')
    const projectAgents = path.join(world.workdir, '.agents', 'skills')
    const keep = await writeSkill(userAgents, 'keep', 'name: keep\ndescription: Keep.')
    const edit = await writeSkill(userAgents, 'edit', 'name: edit\ndescription: Edit.')
    const gone = await writeSkill(projectAgents, 'gone', 'name: gone\ndescription: Gone.')
    await skillsApi().commands.refresh({ workdir: world.workdir })
    const session = await world.sessions.create({ workdir: world.workdir })
    const reminders = (requestIndex: number): string[] => world.fake.requests[requestIndex].messages.filter((m) => m.role === 'system').map((m) => (m.content[0] as { text: string }).text)
    const catalogNames = (): string[] => [...session.task().memory.system.map((segment) => segment.text).join('\n').matchAll(/<name>(\w+)<\/name>/g)].map((match) => match[1])
    await session.send({ text: '一' })
    await session.idle()
    expect(reminders(0)).toEqual([])
    const seen = (await session.records()).filter((record) => record.type === 'ext/skills/seen')
    expect(seen).toHaveLength(1)
    expect(Object.keys((seen[0].data as { skills: Record<string, unknown> }).skills).sort()).toEqual(['edit', 'extension-creator', 'gone', 'keep', 'tool-creator'])
    const added = await writeSkill(userAgents, 'fresh', 'name: fresh\ndescription: Fresh.')
    await fs.writeFile(edit, '---\nname: edit\ndescription: Edited.\n---\nNew body.\n')
    await fs.rm(path.dirname(gone), { recursive: true })
    await waitFor(() => {
      const names = catalogNames()
      return names.includes('fresh') && !names.includes('gone') && session.task().memory.system.some((segment) => segment.text.includes('Edited.'))
    })
    await session.send({ text: '二' })
    await session.idle()
    expect(reminders(1)).toEqual([`<system-reminder>\nskills: added fresh ${added}\nmodified edit ${edit}\nremoved gone ${gone}\n</system-reminder>`])
    expect(keep).toContain('keep')
    await session.send({ text: '三' })
    await session.idle()
    expect(reminders(2)).toEqual(reminders(1))
    expect((await session.records()).filter((record) => record.type === 'ext/skills/seen')).toHaveLength(2)
    const other = await world.sessions.create({ workdir: world.workdir })
    await other.send({ text: '另一个会话' })
    await other.idle()
    expect(world.fake.requests[3].messages.filter((m) => m.role === 'system')).toEqual([])
  }, 30_000)

  it('list 不给 workdir 只看用户层;给一个新目录时当场扫好再答', async () => {
    await writeSkill(path.join(home, '.agents', 'skills'), 'alpha', 'name: alpha\ndescription: Alpha.')
    const fresh = path.join(world.root, 'fresh-project')
    const delta = await writeSkill(path.join(fresh, '.agents', 'skills'), 'delta', 'name: delta\ndescription: Delta.')
    await skillsApi().commands.refresh({})
    expect(placed(await skillsApi().queries.list({})).map((skill) => skill.name)).toEqual(['alpha'])
    expect(placed(await skillsApi().queries.list({ workdir: fresh })).map((skill) => [skill.name, skill.location])).toEqual([
      ['alpha', path.join(home, '.agents', 'skills', 'alpha', 'SKILL.md')],
      ['delta', delta],
    ])
  }, 30_000)

  it('关掉的用户级 skill 哪个会话都不列,点了名的也不列;项目层同名的照常列;已经开着的会话下一轮提醒一次 removed,开回来又列', async () => {
    const user = path.join(home, '.agents', 'skills')
    const alpha = await writeSkill(user, 'alpha', 'name: alpha\ndescription: A.')
    await writeSkill(user, 'beta', 'name: beta\ndescription: B.')
    await writeSkill(user, 'gamma', 'name: gamma\ndescription: G.')
    const projectBeta = await writeSkill(path.join(world.workdir, '.agents', 'skills'), 'beta', 'name: beta\ndescription: Project beta.')
    await skillsApi().commands.refresh({ workdir: world.workdir })
    const open = await world.sessions.create({ workdir: world.workdir })
    const picked = await world.sessions.create({ workdir: world.workdir, settings: { skills: ['alpha', 'gamma'] } })
    const listed = (session: typeof open): string[] => [...session.task().memory.system.map((segment) => segment.text).join('\n').matchAll(/<name>(\w+)<\/name>/g)].map((match) => match[1])
    await open.send({ text: '一' })
    await open.idle()
    expect(listed(open)).toEqual(['alpha', 'gamma', 'beta'])

    const listing = await skillsApi().commands.setEnabled({ names: ['alpha', 'beta'], enabled: false })
    expect(placed(listing).map((skill) => [skill.name, skill.disabled])).toEqual([['alpha', true], ['beta', true], ['gamma', false]])
    expect(world.settings.get('skills')).toEqual({ disabled: ['alpha', 'beta'], trusted: {} })
    expect(placed(await skillsApi().queries.list({ workdir: world.workdir })).map((skill) => [skill.scope, skill.name, skill.disabled])).toEqual([
      ['user', 'alpha', true], ['user', 'beta', true], ['user', 'gamma', false], ['project', 'beta', false],
    ])
    expect(listed(open)).toEqual(['gamma', 'beta'])
    expect(listed(picked)).toEqual(['gamma'])
    expect(open.task().memory.system.map((segment) => segment.text).join('\n')).toContain(projectBeta)

    await open.send({ text: '二' })
    await open.idle()
    const reminders = world.fake.requests.at(-1)!.messages.filter((message) => message.role === 'system').map((message) => (message.content[0] as { text: string }).text)
    expect(reminders).toEqual([`<system-reminder>\nskills: removed alpha ${alpha}\n</system-reminder>`])

    await skillsApi().commands.setEnabled({ names: ['alpha', 'beta'], enabled: true })
    expect(listed(open)).toEqual(['alpha', 'gamma', 'beta'])
  }, 30_000)

  it('同时来的几次开关一次都不丢;关一个没有的名字拒掉、什么都不改;关着的那只文件没了也开得回来', async () => {
    const user = path.join(home, '.agents', 'skills')
    const names = ['alpha', 'beta', 'delta', 'gamma']
    for (const name of names) await writeSkill(user, name, `name: ${name}\ndescription: ${name}.`)
    await skillsApi().commands.refresh({})
    await Promise.all(names.map((name) => skillsApi().commands.setEnabled({ names: [name], enabled: false })))
    expect(world.settings.get('skills')).toEqual({ disabled: names, trusted: {} })
    await expect(skillsApi().commands.setEnabled({ names: ['nope'], enabled: false })).rejects.toMatchObject({ code: 'SKILL_NOT_FOUND' })
    expect(world.settings.get('skills')).toEqual({ disabled: names, trusted: {} })
    await fs.rm(path.join(user, 'alpha'), { recursive: true })
    await skillsApi().commands.refresh({})
    await skillsApi().commands.setEnabled({ names: ['alpha'], enabled: true })
    expect(world.settings.get('skills')).toEqual({ disabled: ['beta', 'delta', 'gamma'], trusted: {} })
  }, 30_000)
})
