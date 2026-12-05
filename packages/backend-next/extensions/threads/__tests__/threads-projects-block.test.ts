import { afterEach, describe, expect, it } from 'vitest'
import type { SealedSessionRecord } from '@onething/contract/session-records'
import { formatLocalTime } from '@onething/contract/session-turns'
import type { TurnBlock } from '@onething/contract/stages'
import type { Session } from '@onething/backend-next/session'
import { buildWorld, type World } from '../../../session/__tests__/session-world.js'
import { agentExtension } from '../../agent/agent-extension.js'
import { threadsExtension } from '../threads-extension.js'
import { PROJECTS_SHOWN, listedProjects, renderProjects } from '../threads-projects-block.js'

let world: World | null = null
afterEach(async () => {
  await world?.dispose()
  world = null
})

const channel = (peer: string) => ({ id: 'im', peer: { kind: 'user' as const, id: peer } })
const runBlocks = (records: readonly SealedSessionRecord[]): readonly TurnBlock[] => records.flatMap((record) => (record.type === 'run/start' ? record.data.environment.blocks : []))
const projectsBlock = async (session: Session): Promise<unknown> => runBlocks(await session.records()).find((block) => block.key === 'projects')?.text ?? null
const say = async (w: World, session: Session, text: string): Promise<void> => {
  await session.send({ text })
  await session.idle()
  w.clock.advance(60_000)
}
const updatedAt = async (w: World, id: string): Promise<number> => (await w.sessions.cards()).find((card) => card.id === id)!.updatedAt!

describe('环境块 projects:工具面含 project_send 的会话每轮现取一份项目目录', () => {
  it('渠道会话每轮带 projects 块:没归档没删的项目按最近活动排,每个三行(标题与工作目录、最近活动;线程看板摘要,卡住的带原因;主聊天最近一次最终回复的时间与头一句);归档的不列;没有 project_send 的会话(普通 chat、项目自己)没有这一块', async () => {
    const w = world = await buildWorld({ extensions: [agentExtension, threadsExtension] })
    const quiet = await w.sessions.create({ kind: 'project', workdir: w.workdir, title: '旁的' })
    const shelved = await w.sessions.create({ kind: 'project', workdir: w.workdir, title: '归档了的' })
    await shelved.appendMeta({ type: 'session/archived', data: { archived: true } })
    w.clock.advance(60_000)
    const busy = await w.sessions.create({ kind: 'project', workdir: w.workdir, title: '新后端' })
    const stuck = await w.sessions.create({ parentSessionId: busy.id, title: '修登录' })
    const done = await w.sessions.create({ parentSessionId: busy.id, title: '补测试' })
    await say(w, stuck, '!tool thread_blocked {"reason":"要你定用哪个库"}')
    await say(w, done, '!tool thread_done {"summary":"补好了。三条都过。"}')
    await say(w, busy, '看看进度')
    const reply = busy.fold().messages.find((m) => m.role === 'assistant')!
    const im = await w.sessions.create({ channel: channel('wx-1') })
    await say(w, im, '在吗')
    expect(await projectsBlock(im)).toBe([
      `新后端 (${w.workdir}), last active ${formatLocalTime(await updatedAt(w, busy.id))}`,
      '  threads: running 0, waiting for approval 0, blocked 1, completed 1; T1 blocked: 要你定用哪个库',
      `  last reply: ${formatLocalTime(reply.time)} echo(1): 看看进度`,
      `旁的 (${w.workdir}), last active ${formatLocalTime(await updatedAt(w, quiet.id))}`,
      '  threads: none',
      '  last reply: none yet',
    ].join('\n'))
    const reminder = w.fake.requests.at(-1)!.messages.filter((m) => m.role === 'system').at(-1)!.content[0]
    expect(reminder).toMatchObject({ kind: 'text', text: expect.stringContaining('\nprojects: 新后端 (') })
    const chat = await w.sessions.create({})
    await say(w, chat, '你好')
    expect(await projectsBlock(chat)).toBeNull()
    expect(await projectsBlock(busy)).toBeNull()
  }, 20_000)

  it(`最多列 ${PROJECTS_SHOWN} 个(最近活动的在前),多出的写一行「N more projects not listed」;一个项目都没有就不出块`, async () => {
    const w = world = await buildWorld({ extensions: [agentExtension, threadsExtension] })
    const lonely = await w.sessions.create({ channel: channel('wx-0') })
    await say(w, lonely, '有项目吗')
    expect(await projectsBlock(lonely)).toBeNull()
    for (let i = 1; i <= PROJECTS_SHOWN + 1; i++) {
      await w.sessions.create({ kind: 'project', workdir: w.workdir, title: `项目${i}` })
      w.clock.advance(60_000)
    }
    const im = await w.sessions.create({ channel: channel('wx-1') })
    await say(w, im, '列一下')
    const lines = String(await projectsBlock(im)).split('\n')
    expect(lines).toHaveLength(PROJECTS_SHOWN * 3 + 1)
    expect(lines[0]).toMatch(new RegExp(`^项目${PROJECTS_SHOWN + 1} \\(`))
    expect(lines.filter((line) => !line.startsWith('  ')).slice(0, PROJECTS_SHOWN).map((line) => line.slice(0, line.indexOf(' (')))).toEqual(Array.from({ length: PROJECTS_SHOWN }, (_, i) => `项目${PROJECTS_SHOWN + 1 - i}`))
    expect(lines.at(-1)).toBe(`1 more project not listed (only the ${PROJECTS_SHOWN} most recently active are shown)`)
  }, 20_000)

  it('纯函数:listedProjects 只要没归档没删的 project、去掉自己、按最近活动倒序(同刻按 id);renderProjects 空表不出块', () => {
    const base = { kind: 'project' as const, spaceId: 'default', title: null, workdir: '/w', parentSessionId: null, ordinal: null, channel: null, providerId: null, modelId: null, pinned: false, archived: false, deleted: false, createdAt: 1, lastSeq: 1 }
    const cards = [
      { ...base, id: 'b', updatedAt: 5 }, { ...base, id: 'a', updatedAt: 5 }, { ...base, id: 'new', updatedAt: 9 }, { ...base, id: 'self', updatedAt: 99 },
      { ...base, id: 'old', archived: true, updatedAt: 50 }, { ...base, id: 'chat', kind: 'chat' as const, updatedAt: 60 },
    ]
    expect(listedProjects(cards, 'self').map((card) => card.id)).toEqual(['new', 'a', 'b'])
    expect(renderProjects([], 0)).toBeNull()
  })
})
