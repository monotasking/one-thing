import os from 'node:os'
import { zValidator } from '@hono/zod-validator'
import { Hono } from 'hono'
import { ContractError } from '@onething/contract/contract-define'
import { DEFAULT_SPACE_ID } from '@onething/contract/spaces'
import { TIMER_PROPOSAL_DISMISSED_RECORD, timerContract, type TimerProposalDismissed } from '@onething/contract/timer'
import { defineExtension, invalidInput, type ExtensionDefinition, type ExtensionSpace } from '@onething/backend-next/extension'
import { TIMER_JOBS_FILE, TimerJobs, firedSpaceOf, isFiredFrom } from './timer-jobs.js'
import { TimerAutomations } from './timer-automations.js'
import { MissedTimers, TIMER_FIRED_KIND, TimerSchedule, missedOnStart } from './timer-schedule.js'
import { TIMER_SETTINGS_VERSION, planTimers, timerSettingsSchema, type TimerSettings } from './timer-settings.js'
import { TimerProposeTool } from './timer-tool-propose.js'

interface SpaceTimers {
  readonly schedule: TimerSchedule
  readonly jobs: TimerJobs
  readonly missed: MissedTimers
  readonly settings: ExtensionSpace['settings']
}

export function createTimerExtension(home: () => string): ExtensionDefinition {
  return defineExtension({
    manifest: {
      id: 'timer',
      name: '自动化',
      texts: ['timer-tool-propose.md'],
      version: '0.0.0',
      description: '自动化:到点往一个会话里发一句话让它跑一轮(来源 ext:timer);一个会话最多一条,条目的 id 就是会话 id,经 timer.create / update / remove / runNow 改,会话删了它跟着没、归档了它自己暂停;暂停着不排、也不算错过,activeFrom 是从什么时候起算;建的时候没给工作目录,就在 ~/onething 下给它建一个以标题命名的空文件夹(重名加序号),文件夹从不自动删;工具 automation_propose 只摆一张卡片,用户点了创建才建,点了不用了记一条 ext/timer/proposal-dismissed。底下是定时器事件源:设置 timer.timers(按空间分,每个空间一份;空间删了它的定时器跟着停、设置文件与状态文件跟着删)里每条五段 cron(时区缺省本机)到点就往收件账本记一条 fired { timerId, scheduledAt, spaceId }(去重键 <空间>/<timerId>@scheduledAt,重启重算到同一个到点不重复);停机期间错过的到点不补发,激活时每条定时器只记一条 missed { timerId, spaceId }(最近那个错过的到点;只看这个空间状态文件的 since 之后的 fired,所以同一个 id 删了再建不按旧的 fired 补),醒来晚了跳过的到点同样只记一条 missed;设置改了当场重排;timer.list 列一个空间(入参 spaceId,不给是 default)每条的下一次到点与问题,有问题的条目跳过、不挡别的。试车题 T11:条目配了 workflow 的,每条 fired 落账后由账本记录触发起一个 Job(输入 = 条目的 input 加 timerId、scheduledAt),每个空间的状态文件是按空间的 derived 存储里的 jobs.json(spaces/<空间>/ext/timer/derived/,随空间删)—— since(这份状态从收件账本哪一条起算)、处理到的收件 seq、每条定时器最近一次起的 Job,重启从处理到的那条之后补处理这个空间的 fired、同一条 fired 不重起;Job 落在定时器所在的空间(它建的会话与模型请求都在那个空间);起 Job 带去重键 <空间>/<timerId>@scheduledAt,所以起了 Job 但 jobs.json 没来得及写就断电,重开后同一条 fired 也只答那个 Job;missed 不起 Job;jobs.json 丢了(或空间是新建的)since 与处理到的 seq 都从收件账本最新一条起(有这个空间的旧 fired 时记一行 warn),不回放以前的 fired、lastJobId 为空;旧版共享的 ext/timer/derived/jobs.json 不读,激活时删掉。',
      storage: { kinds: ['derived'] },
      settings: { version: TIMER_SETTINGS_VERSION, scope: 'space', schema: timerSettingsSchema },
    },
    async activate(api) {
      const source = api.inbox.registerSource()
      await api.storage.remove('derived', TIMER_JOBS_FILE)
      const timers = new Map<string, SpaceTimers>()
      await api.spaces.each(async (space) => {
        const schedule = new TimerSchedule(api, source, space.spaceId)
        const jobs = await TimerJobs.open(api, source.source, space, (timerId) => schedule.planOf(timerId))
        const missed = new MissedTimers(source.source, space.spaceId)
        const entry: SpaceTimers = { schedule, jobs, missed, settings: space.settings }
        timers.set(space.spaceId, entry)
        space.onDispose(async () => {
          schedule.stop()
          if (timers.get(space.spaceId) === entry) timers.delete(space.spaceId)
          await jobs.close()
        })
        const plans = planTimers(space.settings.get<TimerSettings>().timers)
        for (const { timerId, dueAt } of missedOnStart(plans, await api.inbox.read({ after: jobs.since }), source.source, api.clock.now(), space.spaceId)) await source.missed(TIMER_FIRED_KIND, dueAt, { timerId, spaceId: space.spaceId })
        for (const record of await api.inbox.read({ after: jobs.since })) missed.note(record)
        schedule.replace(plans)
        space.settings.onChange(() => schedule.replace(planTimers(space.settings.get<TimerSettings>().timers)))
        await jobs.drain()
      })
      api.inbox.observe((record) => {
        for (const { missed } of timers.values()) missed.note(record)
        if (!isFiredFrom(record, source.source)) return undefined
        const spaceId = firedSpaceOf(record)
        return spaceId === null ? undefined : timers.get(spaceId)?.jobs.drain()
      })
      const spaceTimers = (spaceId: string): SpaceTimers => {
        const entry = timers.get(spaceId)
        if (entry === undefined) throw new ContractError('SPACE_NOT_FOUND', `空间清单里没有这个空间(或它正在删):${spaceId}`)
        return entry
      }
      const cardsIn = ({ schedule, jobs, missed }: SpaceTimers) => schedule.cards(jobs.lastJobIds(), missed)
      const automations = new TimerAutomations(api, (spaceId) => {
        const entry = spaceTimers(spaceId)
        return { settings: entry.settings, card: (timerId) => cardsIn(entry).find((card) => card.id === timerId) ?? null }
      }, home)
      api.sessions.observe(async ({ sessionId, record }) => {
        if (record.type !== 'session/deleted' && record.type !== 'session/archived') return
        if (!timers.has(api.sessions.spaceOf(sessionId))) return
        if (record.type === 'session/deleted') await automations.remove(sessionId)
        else if (record.data.archived) await automations.pauseIfAny(sessionId)
      })
      api.tools.register(new TimerProposeTool(api))
      const { commands, queries } = timerContract
      const routes = new Hono()
      routes.post('/api/timer/list', zValidator('json', queries.list.input, invalidInput), (c) => c.json({ timers: cardsIn(spaceTimers(c.req.valid('json').spaceId ?? DEFAULT_SPACE_ID)) }))
      routes.post('/api/timer/create', zValidator('json', commands.create.input, invalidInput), async (c) => c.json(await automations.create(c.req.valid('json'))))
      routes.post('/api/timer/update', zValidator('json', commands.update.input, invalidInput), async (c) => c.json(await automations.update(c.req.valid('json'))))
      routes.post('/api/timer/remove', zValidator('json', commands.remove.input, invalidInput), async (c) => c.json({ removed: await automations.remove(c.req.valid('json').sessionId) }))
      routes.post('/api/timer/runNow', zValidator('json', commands.runNow.input, invalidInput), async (c) => {
        const { sessionId } = c.req.valid('json')
        await spaceTimers(await automations.requireSpaceId(sessionId)).schedule.fireNow(sessionId)
        return c.json({ accepted: true as const })
      })
      routes.post('/api/timer/dismissProposal', zValidator('json', commands.dismissProposal.input, invalidInput), async (c) => {
        const { sessionId, callId } = c.req.valid('json')
        await api.ledger.append(sessionId, { type: TIMER_PROPOSAL_DISMISSED_RECORD, data: { callId } satisfies TimerProposalDismissed })
        return c.json({ dismissed: true as const })
      })
      api.http.mount(routes, [timerContract])
    },
  })
}

export const timerExtension = createTimerExtension(() => os.homedir())
