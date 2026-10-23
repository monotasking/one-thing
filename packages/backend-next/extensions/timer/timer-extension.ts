import { zValidator } from '@hono/zod-validator'
import { Hono } from 'hono'
import { ContractError } from '@onething/contract/contract-define'
import { DEFAULT_SPACE_ID } from '@onething/contract/spaces'
import { timerContract } from '@onething/contract/timer'
import { defineExtension, invalidInput } from '@onething/backend-next/extension'
import { TIMER_JOBS_FILE, TimerJobs, firedSpaceOf, isFiredFrom } from './timer-jobs.js'
import { TIMER_FIRED_KIND, TimerSchedule, missedOnStart } from './timer-schedule.js'
import { TIMER_SETTINGS_VERSION, planTimers, timerSettingsSchema, type TimerSettings } from './timer-settings.js'

interface SpaceTimers {
  readonly schedule: TimerSchedule
  readonly jobs: TimerJobs
}

export const timerExtension = defineExtension({
  manifest: {
    id: 'timer',
    name: '定时器',
    version: '0.0.0',
    description: '定时器事件源:设置 timer.timers(按空间分,每个空间一份;空间删了它的定时器跟着停、设置文件与状态文件跟着删)里每条五段 cron(时区缺省本机)到点就往收件账本记一条 fired { timerId, scheduledAt, spaceId }(去重键 <空间>/<timerId>@scheduledAt,重启重算到同一个到点不重复);停机期间错过的到点不补发,激活时每条定时器只记一条 missed { timerId, spaceId }(最近那个错过的到点;只看这个空间状态文件的 since 之后的 fired,所以同一个 id 删了再建不按旧的 fired 补),醒来晚了跳过的到点同样只记一条 missed;设置改了当场重排;timer.list 列一个空间(入参 spaceId,不给是 default)每条的下一次到点与问题,有问题的条目跳过、不挡别的。试车题 T11:条目配了 workflow 的,每条 fired 落账后由账本记录触发起一个 Job(输入 = 条目的 input 加 timerId、scheduledAt),每个空间的状态文件是按空间的 derived 存储里的 jobs.json(spaces/<空间>/ext/timer/derived/,随空间删)—— since(这份状态从收件账本哪一条起算)、处理到的收件 seq、每条定时器最近一次起的 Job,重启从处理到的那条之后补处理这个空间的 fired、同一条 fired 不重起;Job 落在定时器所在的空间(它建的会话与模型请求都在那个空间);起 Job 带去重键 <空间>/<timerId>@scheduledAt,所以起了 Job 但 jobs.json 没来得及写就断电,重开后同一条 fired 也只答那个 Job;missed 不起 Job;jobs.json 丢了(或空间是新建的)since 与处理到的 seq 都从收件账本最新一条起(有这个空间的旧 fired 时记一行 warn),不回放以前的 fired、lastJobId 为空;旧版共享的 ext/timer/derived/jobs.json 不读,激活时删掉。',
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
      const entry: SpaceTimers = { schedule, jobs }
      timers.set(space.spaceId, entry)
      space.onDispose(async () => {
        schedule.stop()
        if (timers.get(space.spaceId) === entry) timers.delete(space.spaceId)
        await jobs.close()
      })
      const plans = planTimers(space.settings.get<TimerSettings>().timers)
      for (const { timerId, dueAt } of missedOnStart(plans, await api.inbox.read({ after: jobs.since }), source.source, api.clock.now(), space.spaceId)) await source.missed(TIMER_FIRED_KIND, dueAt, { timerId, spaceId: space.spaceId })
      schedule.replace(plans)
      space.settings.onChange(() => schedule.replace(planTimers(space.settings.get<TimerSettings>().timers)))
      await jobs.drain()
    })
    api.inbox.observe((record) => {
      if (!isFiredFrom(record, source.source)) return undefined
      const spaceId = firedSpaceOf(record)
      return spaceId === null ? undefined : timers.get(spaceId)?.jobs.drain()
    })
    const routes = new Hono()
    routes.post('/api/timer/list', zValidator('json', timerContract.queries.list.input, invalidInput), (c) => {
      const spaceId = c.req.valid('json').spaceId ?? DEFAULT_SPACE_ID
      const entry = timers.get(spaceId)
      if (entry === undefined) throw new ContractError('SPACE_NOT_FOUND', `空间清单里没有这个空间(或它正在删):${spaceId}`)
      return c.json({ timers: entry.schedule.cards(entry.jobs.lastJobIds()) })
    })
    api.http.mount(routes, [timerContract])
  },
})
