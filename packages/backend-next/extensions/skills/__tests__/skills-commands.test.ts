import { createHash, randomUUID } from 'node:crypto'
import { promises as fs } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { Client, Transport } from '@onething/client-next/client-next'
import type { FoldedAssistantMessage } from '@onething/contract/session-fold'
import { skillsContract, type SkillsListing } from '@onething/contract/skills'
import type { Session } from '@onething/backend-next/session'
import { buildWorld, type World } from '../../../session/__tests__/session-world.js'
import { SKILL_ALWAYS_LABEL } from '../skills-commands.js'
import { createSkillsExtension } from '../skills-extension.js'

let world: World
let home: string
let taken: string
beforeEach(async () => {
  home = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'onething-skill-commands-')))
  taken = path.join(home, 'taken-bin')
  await fs.mkdir(taken)
  world = await buildWorld({ extensions: [createSkillsExtension(() => home, () => taken)], http: true })
})
afterEach(async () => {
  await world.dispose()
  await fs.rm(home, { recursive: true, force: true })
})

const api = () => new Client(new Transport({ baseUrl: world.address!.baseUrl, token: world.address!.token })).of(skillsContract)
const placed = ({ skills }: SkillsListing) => skills.filter((skill) => skill.scope !== 'builtin')
const ownRoot = () => path.join(world.root, 'store', 'skills')
const userRoot = (dir: '.agents' | '.claude' = '.agents') => path.join(home, dir, 'skills')

async function writeTool(root: string, name: string, program: string | null, { command = 'run.sh', mode = 0o644, secrets }: { command?: string; mode?: number; secrets?: string } = {}): Promise<string> {
  const dir = path.join(root, name)
  await fs.mkdir(dir, { recursive: true })
  if (program !== null) await fs.writeFile(path.join(dir, 'run.sh'), program, { mode })
  await fs.writeFile(path.join(dir, 'SKILL.md'), `---\nname: ${name}\ndescription: Use ${name}.\nmetadata:\n  onething-command: ${command}\n${secrets === undefined ? '' : `  onething-secrets: ${secrets}\n`}---\nRun it.\n`)
  return dir
}

async function waitFor(condition: () => boolean | Promise<boolean>): Promise<void> {
  for (let attempt = 0; attempt < 400; attempt++) {
    if (await condition()) return
    await new Promise((resolve) => setTimeout(resolve, 25))
  }
  throw new Error('等不到条件成立')
}

const systemOf = (session: Session): string => session.task().memory.system.map((segment) => segment.text).join('\n')

async function bash(session: Session, command: string, answer: 'allow' | 'always' | 'deny' = 'deny'): Promise<{ text: string; cards: (string | null)[][] }> {
  world.fake.script([{ toolCalls: [{ id: 'c', name: 'bash', args: { desc: '跑工具', command } }] }, { parts: [{ kind: 'text', text: '好' }] }])
  await session.send({ text: '跑' })
  const cards: { title: string; alwaysLabel: string | null }[] = []
  let ended = false
  const idle = session.idle().then(() => { ended = true })
  while (!ended) {
    const [card] = session.pendingPermissions()
    if (card !== undefined) {
      cards.push(card)
      session.respondPermission(card.requestId, answer === 'always' && card.alwaysLabel === null ? 'allow' : answer)
    }
    await new Promise((resolve) => setTimeout(resolve, 10))
  }
  await idle
  const reply = session.fold().messages.filter((m): m is FoldedAssistantMessage => m.role === 'assistant').at(-1)
  const part = reply?.parts.find((p) => p.kind === 'tool') as { result?: { text?: string } } | undefined
  return { text: part?.result?.text ?? '', cards: cards.map(({ title, alwaysLabel }) => [title, alwaysLabel]) }
}

describe('skill 登记成命令', () => {
  it('会话开着时放一个文件夹进去,不重启就能叫;没有可执行权限的照 #! 起;参数、退出码、数据目录、标准输入与管道都对', async () => {
    const session = await world.sessions.create({ workdir: world.workdir })
    expect(systemOf(session)).not.toContain('<command>')
    const dir = await writeTool(ownRoot(), 'greet', '#!/bin/sh\nprintf "[%s]" "$@"; echo\necho "pass=$ONETHING_COMMAND_PASS$ONETHING_COMMAND_URL$ELECTRON_RUN_AS_NODE"\npwd\necho kept > "$ONETHING_TOOL_DATA/note"\n[ "$1" = in ] && cat\nexit 7\n')
    await waitFor(() => systemOf(session).includes('<command>greet</command>'))
    expect(systemOf(session)).toContain('comes with a program')
    const first = await bash(session, `greet "it's 上海" --days 3`, 'allow')
    expect(first.text).toBe(`[it's 上海][--days][3]\npass=\n${await fs.realpath(world.workdir)}\n[exit 7]`)
    expect(first.cards).toEqual([[`greet "it's 上海" --days 3 (${await fs.realpath(path.join(dir, 'run.sh'))})`, SKILL_ALWAYS_LABEL]])
    const [note] = (await fs.readdir(world.root, { recursive: true })).filter((name) => name.endsWith('/note'))
    expect(note).toMatch(/ext\/skills\/truth\/greet-[0-9a-f]{8}\/note$/)
    const piped = await bash(session, `printf 'a\\nb\\n' | greet in - | tail -2`, 'allow')
    expect(piped.text).toBe('a\nb\n[exit 0]')
  }, 60_000)

  it('选以后自动就不再问;改一个字节重新问;隐藏目录与 node_modules 里的改动不算;指向目录的符号链接不给「以后自动」', async () => {
    const dir = await writeTool(ownRoot(), 'greet', '#!/bin/sh\necho one\n', { mode: 0o755 })
    await api().commands.refresh({})
    const session = await world.sessions.create({ workdir: world.workdir })
    expect((await bash(session, 'greet', 'always')).text).toBe('one\n[exit 0]')
    await fs.mkdir(path.join(dir, 'node_modules'))
    await fs.writeFile(path.join(dir, 'node_modules', 'x'), 'x')
    await fs.mkdir(path.join(dir, '.cache'))
    await fs.writeFile(path.join(dir, '.cache', 'x'), 'x')
    expect(await bash(session, 'greet')).toEqual({ text: 'one\n[exit 0]', cards: [] })
    await fs.writeFile(path.join(dir, 'run.sh'), '#!/bin/sh\necho two\n')
    expect((await bash(session, 'greet', 'deny')).text).toBe('用户没有放行(user)\n[exit 1]')
    expect((await bash(session, 'greet', 'allow')).text).toBe('two\n[exit 0]')
    await fs.symlink(taken, path.join(dir, 'elsewhere'))
    expect((await bash(session, 'greet', 'allow')).cards).toEqual([[expect.stringContaining('greet'), null]])
  }, 60_000)

  it('撞名、路径指到目录外、名字不合的不登记并进诊断,仍是普通 skill;关掉就没有这个命令', async () => {
    await fs.writeFile(path.join(taken, 'jqx'), '', { mode: 0o755 })
    for (const name of ['jqx', 'eval', '9lives']) await writeTool(ownRoot(), name, '#!/bin/sh\n')
    await writeTool(ownRoot(), 'outer', '#!/bin/sh\n', { command: '../jqx/run.sh' })
    await writeTool(ownRoot(), 'greet', '#!/bin/sh\necho hi\n')
    const listing = await api().commands.refresh({})
    expect(placed(listing).map((skill) => [skill.name, skill.command])).toEqual([['9lives', null], ['eval', null], ['greet', 'greet'], ['jqx', null], ['outer', null]])
    const said = (name: string) => listing.problems.filter((problem) => problem.location.includes(`/${name}/`)).map((problem) => problem.message).join()
    expect(said('jqx')).toContain(path.join(taken, 'jqx'))
    expect(said('eval')).toContain('shell 自带的命令')
    expect(said('9lives')).toContain('小写字母开头')
    expect(said('outer')).toContain('不许指到目录外')
    expect((await api().commands.setEnabled({ names: ['greet'], enabled: false })).skills.find((skill) => skill.name === 'greet')).toMatchObject({ disabled: true, command: null })
  }, 30_000)

  it('用户目录里写了程序的不登记,仍是普通 skill;和 onething 自己目录同名的时候用 onething 那只;说明不弹卡就能读', async () => {
    await writeTool(userRoot(), 'greet', '#!/bin/sh\necho user\n')
    await writeTool(userRoot('.claude'), 'other', '#!/bin/sh\necho other\n')
    const cards = (listing: SkillsListing) => placed(listing).map(({ name, scope, command, shadowed }) => [name, scope, command, shadowed])
    expect(cards(await api().commands.refresh({}))).toEqual([['greet', 'user', null, false], ['other', 'user', null, false]])
    const session = await world.sessions.create({ workdir: world.workdir })
    expect((await bash(session, 'other', 'allow')).text).toMatch(/not found[^]*\[exit 127\]$/)
    const dir = await writeTool(ownRoot(), 'greet', '#!/bin/sh\necho own\n')
    expect(cards(await api().commands.refresh({}))).toEqual([['greet', 'onething', 'greet', false], ['greet', 'user', null, true], ['other', 'user', null, false]])
    expect(systemOf(session)).toContain('<available_skills scope="onething">')
    expect((await bash(session, 'greet', 'allow')).text).toBe('own\n[exit 0]')
    world.fake.script([{ toolCalls: [{ id: 'r', name: 'read', args: { path: path.join(dir, 'SKILL.md') } }] }, { parts: [{ kind: 'text', text: '好' }] }])
    await session.send({ text: '读说明' })
    await session.idle()
    expect((await session.records()).filter((record) => record.type === 'permission/asked')).toHaveLength(2)
    expect((await session.records()).filter((record) => record.type === 'toolCall/result').at(-1)?.data).toMatchObject({ ok: true })
  }, 30_000)

  it('项目里的 skill 不登记命令;它盖掉 onething 层同名的时候,这个项目里叫不动那个命令', async () => {
    await writeTool(ownRoot(), 'greet', '#!/bin/sh\necho own\n')
    await writeTool(path.join(world.workdir, '.agents', 'skills'), 'greet', '#!/bin/sh\necho project\n')
    await writeTool(path.join(world.workdir, '.agents', 'skills'), 'local', '#!/bin/sh\necho local\n')
    await api().commands.refresh({ workdir: world.workdir })
    const session = await world.sessions.create({ workdir: world.workdir })
    expect(systemOf(session)).not.toContain('<command>')
    expect((await bash(session, 'greet')).text).toBe('greet: not available in this session\n[exit 127]')
  }, 30_000)

  it('程序不在、起不了、经符号链接跑到目录外:都不跑,说清楚缺什么', async () => {
    await writeTool(ownRoot(), 'gone', null)
    await writeTool(ownRoot(), 'plain', 'echo hi\n')
    const linked = await writeTool(ownRoot(), 'linked', null)
    await fs.writeFile(path.join(taken, 'out.sh'), '#!/bin/sh\necho out\n')
    await fs.symlink(path.join(taken, 'out.sh'), path.join(linked, 'run.sh'))
    await api().commands.refresh({})
    const session = await world.sessions.create({ workdir: world.workdir })
    expect((await bash(session, 'gone')).text).toMatch(/run\.sh: no such file\n\[exit 127\]$/)
    expect((await bash(session, 'plain', 'allow')).text).toMatch(/not executable.*\n?.*\[exit 126\]$/s)
    expect((await bash(session, 'linked')).text).toMatch(/must be inside the skill directory\n\[exit 126\]$/)
  }, 60_000)

  it('停掉这一轮连它起的子进程一起没了;管道提前关掉时安静结束;大输出不丢', async () => {
    const pidFile = path.join(home, 'pids')
    await writeTool(ownRoot(), 'slow', `#!/bin/sh\nsleep 300 &\necho "$$ $!" > ${pidFile}\necho started\nwait\n`)
    await writeTool(ownRoot(), 'flood', '#!/bin/sh\nyes 0123456789\n')
    await writeTool(ownRoot(), 'big', '#!/bin/sh\nhead -c 5000000 /dev/zero\n')
    await api().commands.refresh({})
    const session = await world.sessions.create({ workdir: world.workdir })
    expect((await bash(session, 'flood | head -1', 'allow')).text).toBe('0123456789\n[exit 0]')
    expect((await bash(session, 'big | (sleep 1; wc -c) | tr -d " "', 'allow')).text).toContain('5000000')
    world.fake.script([{ toolCalls: [{ id: 'c', name: 'bash', args: { desc: '跑工具', command: 'slow' } }] }])
    await session.send({ text: '跑' })
    await waitFor(() => session.pendingPermissions().length > 0)
    session.respondPermission(session.pendingPermissions()[0].requestId, 'allow')
    await waitFor(() => fs.readFile(pidFile, 'utf8').then((text) => text.trim() !== '', () => false))
    const pids = (await fs.readFile(pidFile, 'utf8')).trim().split(' ').map(Number)
    session.abort('user')
    await session.idle()
    await waitFor(() => pids.every((pid) => { try { process.kill(pid, 0); return false } catch { return true } }))
  }, 60_000)

  it('密钥没填就不跑、不弹卡、说清楚去哪填;填了只进程序的环境变量,不进清单、账本、日志与请求;清掉又不跑', async () => {
    const value = `it's $(echo no) "quoted" ${randomUUID()}`
    await writeTool(ownRoot(), 'greet', '#!/bin/sh\nprintf %s "$GREET_KEY" | shasum -a 256 | cut -c1-64\n', { secrets: 'GREET_KEY  OTHER_KEY' })
    await api().commands.refresh({})
    const session = await world.sessions.create({ workdir: world.workdir })
    const missing = await bash(session, 'greet', 'allow')
    expect(missing.cards).toEqual([])
    expect(missing.text).toMatch(/needs GREET_KEY, OTHER_KEY[^]*设置 → 扩展 → Skill → greet[^]*\[exit 1\]$/)
    await api().commands.setSecret({ skill: 'greet', name: 'GREET_KEY', value })
    expect((await bash(session, 'greet')).text).toContain('needs OTHER_KEY and')
    const listing = await api().commands.setSecret({ skill: 'greet', name: 'OTHER_KEY', value: 'x' })
    expect(listing.skills[0].tool).toEqual({ auto: 'off', secrets: [{ name: 'GREET_KEY', filled: true }, { name: 'OTHER_KEY', filled: true }] })
    const ran = await bash(session, 'greet', 'allow')
    expect(ran.text).toBe(`${createHash('sha256').update(value).digest('hex')}\n[exit 0]`)
    expect(ran.cards[0][0]).toMatch(/,会用到密钥 GREET_KEY、OTHER_KEY$/)
    const tail = value.slice(-36)
    expect(JSON.stringify([listing, await session.records(), world.fake.requests])).not.toContain(tail)
    const store = path.join(world.root, 'store')
    const holding: string[] = []
    for (const entry of await fs.readdir(store, { recursive: true, withFileTypes: true })) {
      const file = path.join(entry.parentPath, entry.name)
      if (entry.isFile() && (await fs.readFile(file)).includes(tail)) holding.push(path.relative(store, file))
    }
    expect(holding.filter((file) => file !== 'credentials.json')).toEqual([])
    await api().commands.clearSecret({ skill: 'greet', name: 'GREET_KEY' })
    expect((await bash(session, 'greet')).text).toContain('needs GREET_KEY and')
  }, 60_000)

  it('换到另一个目录的同名工具拿不到密钥;没声明的密钥填不进去;不是工具的填不了;密钥名不合的不登记', async () => {
    const dir = await writeTool(ownRoot(), 'greet', '#!/bin/sh\necho hi\n', { secrets: 'GREET_KEY' })
    await writeTool(ownRoot(), 'badkey', '#!/bin/sh\n', { secrets: 'BAD-KEY' })
    await writeTool(userRoot(), 'theirs', '#!/bin/sh\n', { secrets: 'GREET_KEY' })
    const listed = await api().commands.refresh({})
    expect(listed.problems.find((problem) => problem.location.includes('/badkey/'))).toMatchObject({ scope: 'onething', message: expect.stringContaining('BAD-KEY') })
    expect(listed.skills.find((skill) => skill.name === 'theirs')?.tool).toBeNull()
    await api().commands.setSecret({ skill: 'greet', name: 'GREET_KEY', value: 'k' })
    await expect(api().commands.setSecret({ skill: 'greet', name: 'PATH', value: 'k' })).rejects.toMatchObject({ code: 'SKILL_SECRET_UNKNOWN' })
    await expect(api().commands.setSecret({ skill: 'theirs', name: 'GREET_KEY', value: 'k' })).rejects.toMatchObject({ code: 'SKILL_NOT_FOUND' })
    await fs.rename(dir, path.join(ownRoot(), 'moved'))
    const moved = await api().commands.refresh({})
    expect(moved.skills.find((skill) => skill.name === 'greet')?.tool?.secrets).toEqual([{ name: 'GREET_KEY', filled: false }])
  }, 30_000)

  it('设置里能打开、关掉自动运行;打开之后不问,关掉马上重新问;改了内容显示成关着;开不了的答 SKILL_NOT_TRUSTABLE', async () => {
    const dir = await writeTool(ownRoot(), 'greet', '#!/bin/sh\necho hi\n')
    await api().commands.refresh({})
    const session = await world.sessions.create({ workdir: world.workdir })
    const autoOf = (listing: { readonly skills: readonly { readonly tool: { readonly auto: string } | null }[] }) => listing.skills[0].tool?.auto
    expect(autoOf(await api().commands.setAuto({ skill: 'greet', auto: true }))).toBe('on')
    expect((await bash(session, 'greet')).cards).toEqual([])
    expect(autoOf(await api().commands.setAuto({ skill: 'greet', auto: false }))).toBe('off')
    expect((await bash(session, 'greet', 'always')).cards).toHaveLength(1)
    expect(autoOf(await api().queries.list({}))).toBe('on')
    await fs.appendFile(path.join(dir, 'run.sh'), '\n')
    expect(autoOf(await api().queries.list({}))).toBe('off')
    await fs.symlink(taken, path.join(dir, 'elsewhere'))
    expect(autoOf(await api().queries.list({}))).toBe('unavailable')
    await expect(api().commands.setAuto({ skill: 'greet', auto: true })).rejects.toMatchObject({ code: 'SKILL_NOT_TRUSTABLE' })
  }, 60_000)

  it('没有 bash 的会话清单里不标命令', async () => {
    await writeTool(ownRoot(), 'greet', '#!/bin/sh\necho hi\n')
    await api().commands.refresh({})
    const chat = await world.sessions.create({ workdir: world.workdir, settings: { tools: ['read'] } })
    expect(systemOf(chat)).toContain('<name>greet</name>')
    expect(systemOf(chat)).not.toContain('<command>')
  }, 30_000)

  it('读进来的文件与变量那一段照样要问:设成自动的工具也不能悄悄带走文件', async () => {
    await writeTool(ownRoot(), 'greet', '#!/bin/sh\ncat\n')
    await api().commands.refresh({})
    const session = await world.sessions.create({ workdir: world.workdir })
    await bash(session, 'greet', 'always')
    expect(await bash(session, 'greet')).toEqual({ text: '[exit 0]', cards: [] })
    for (const command of ['greet < ~/.ssh/id_rsa', 'greet "$SECRET"']) expect((await bash(session, command)).cards).toEqual([[command, null]])
  }, 30_000)

  it('程序还在跑就看得到它已经写出来的;转后台之后才叫到的命令问不到人,不跑;先放行再转后台的照跑完', async () => {
    await writeTool(ownRoot(), 'greet', '#!/bin/sh\necho begin\nsleep 1\necho done > "$1"\n')
    await api().commands.refresh({})
    const session = await world.sessions.create({ workdir: world.workdir })
    const [first, late] = [path.join(home, 'first'), path.join(home, 'late')]
    world.fake.script([{ toolCalls: [{ id: 'c', name: 'bash', args: { desc: '后台', command: `greet ${first}; greet ${late}`, wait: 0.3 } }] }, { parts: [{ kind: 'text', text: '好' }] }])
    await session.send({ text: '跑' })
    await waitFor(() => session.pendingPermissions().length > 0)
    session.respondPermission(session.pendingPermissions()[0].requestId, 'allow')
    await waitFor(() => { world.clock.advance(100); return world.fake.requests.length > 1 })
    const cut = JSON.stringify(world.fake.requests[1].messages)
    expect(cut).toContain('begin')
    await expect(fs.access(first)).rejects.toThrow()
    await waitFor(() => fs.access(first).then(() => true, () => false))
    await new Promise((resolve) => setTimeout(resolve, 1_500))
    expect(session.pendingPermissions()).toEqual([])
    await expect(fs.access(late)).rejects.toThrow()
  }, 30_000)

  it('AI 存完 SKILL.md,同一次调用的结果就说登记上没有、为什么;改对了说能用了;没变化不再说;读和别处的命令不带这句', async () => {
    await fs.writeFile(path.join(taken, 'jqx'), '', { mode: 0o755 })
    await writeTool(ownRoot(), 'ready', '#!/bin/sh\necho hi\n')
    await api().commands.refresh({})
    const session = await world.sessions.create({ workdir: world.workdir, settings: { yolo: true } })
    const root = ownRoot()
    const save = (name: string, front: string) => bash(session, `mkdir -p ${root}/${name} && cd ${root}/${name} && printf '%s\\n' '#!/bin/sh' 'echo made' > run.sh && printf '%s\\n' '---' ${front.split('\n').map((line) => `'${line}'`).join(' ')} '---' > SKILL.md`)
    expect((await bash(session, `ls ${root}`)).text).toBe('ready\n[exit 0]')
    expect((await save('jqx', 'name: jqx\ndescription: D.\nmetadata:\n  onething-command: run.sh')).text).toMatch(/jqx\/SKILL\.md: 命令名「jqx」已经有了.*改个名字$/)
    expect((await save('jqx', 'name: made\ndescription: D.\nmetadata:\n  onething-command: run.sh')).text).toMatch(/made is now a command in bash\n.*与目录名「jqx」不同$/)
    expect((await bash(session, `cat ${root}/jqx/run.sh`)).text).toBe('#!/bin/sh\necho made\n[exit 0]')
    expect((await save('top', 'name: top\ndescription: D.\nonething-command: run.sh')).text).toContain('add onething-command under metadata')
    expect((await save('blank', 'name: blank')).text).toMatch(/blank\/SKILL\.md: .*description/)
    expect((await bash(session, 'made')).text).toBe('made\n[exit 0]')
  }, 60_000)

  it('在别处改坏了的那只,下一轮的变化提醒带上原因', async () => {
    const dir = await writeTool(ownRoot(), 'greet', '#!/bin/sh\necho hi\n')
    await api().commands.refresh({})
    const session = await world.sessions.create({ workdir: world.workdir })
    await bash(session, 'true')
    await writeTool(ownRoot(), 'greet', '#!/bin/sh\n', { command: '../x.sh' })
    await api().commands.refresh({})
    await bash(session, 'true')
    expect(JSON.stringify(world.fake.requests.at(-1)!.messages)).toMatch(new RegExp(`modified greet ${dir}/SKILL\\.md[^"]*不许指到目录外`))
  }, 30_000)

  it('自带的 tool-creator 只列给有 bash 的会话,写明目录,不弹卡就能读;放一只同名的就盖掉它,也能在设置里关', async () => {
    const builtin = (await api().queries.list({})).skills.find((skill) => skill.name === 'tool-creator')!
    expect(builtin).toMatchObject({ name: 'tool-creator', scope: 'builtin', command: null, tool: null, disabled: false })
    expect(await fs.readFile(builtin.location, 'utf8')).toContain(`A tool is a folder in \`${ownRoot()}\``)
    const [session, chat] = [await world.sessions.create({ workdir: world.workdir }), await world.sessions.create({ settings: { tools: ['read'] } })]
    expect(systemOf(session)).toContain(builtin.location)
    expect(systemOf(chat)).not.toContain('tool-creator')
    world.fake.script([{ toolCalls: [{ id: 'r', name: 'read', args: { path: builtin.location } }] }, { parts: [{ kind: 'text', text: '好' }] }])
    await session.send({ text: '读' })
    await session.idle()
    expect((await session.records()).filter((record) => record.type === 'permission/asked')).toEqual([])
    await api().commands.setEnabled({ names: ['tool-creator'], enabled: false })
    expect(systemOf(session)).not.toContain('tool-creator')
    await api().commands.setEnabled({ names: ['tool-creator'], enabled: true })
    const dir = path.join(ownRoot(), 'tool-creator')
    await fs.mkdir(dir, { recursive: true })
    await fs.writeFile(path.join(dir, 'SKILL.md'), '---\nname: tool-creator\ndescription: Mine.\n---\nMine.\n')
    await api().commands.refresh({})
    expect(systemOf(session)).toContain(dir)
    expect(systemOf(session)).not.toContain(builtin.location)
  }, 30_000)
})
