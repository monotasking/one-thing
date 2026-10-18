import { zValidator } from '@hono/zod-validator'
import { Hono } from 'hono'
import { timerContract } from '@onething/contract/timer'
import { defineExtension, invalidInput } from '@onething/backend-next/extension'
import { TimerJobs, isFiredFrom } from './timer-jobs.js'
import { TIMER_FIRED_KIND, TimerSchedule, missedOnStart } from './timer-schedule.js'
import { TIMER_SETTINGS_VERSION, planTimers, timerSettingsSchema, type TimerSettings } from './timer-settings.js'

export const timerExtension = defineExtension({
  manifest: {
    id: 'timer',
    name: '定时器',
    version: '0.0.0',
    description: '定时器事件源:设置 timer.timers 里每条五段 cron(时区缺省本机)到点就往收件账本记一条 fired { timerId, scheduledAt }(去重键 timerId@scheduledAt,重启重算到同一个到点不重复);停机期间错过的到点不补发,激活时每条定时器只记一条 missed { timerId }(最近那个错过的到点),醒来晚了跳过的到点同样只记一条 missed;设置改了当场重排;timer.list 列每条的下一次到点与问题,有问题的条目跳过、不挡别的。试车题 T11:条目配了 workflow 的,每条 fired 落账后由账本记录触发起一个 Job(输入 = 条目的 input 加 timerId、scheduledAt),derived 存储里的 jobs.json 记处理到的收件 seq,重启从它之后补处理、同一条 fired 不重起;起 Job 带去重键 timerId@scheduledAt,所以起了 Job 但 jobs.json 没来得及写就断电,重开后同一条 fired 也只答那个 Job;missed 不起 Job;jobs.json 丢了从收件账本最新一条之后起(记一行 warn),不回放以前的 fired。',
    storage: { kinds: ['derived'] },
    settings: { version: TIMER_SETTINGS_VERSION, schema: timerSettingsSchema },
  },
  async activate(api) {
    const source = api.inbox.registerSource()
    const schedule = new TimerSchedule(api, source)
    api.onDispose(() => schedule.stop())
    const jobs = await TimerJobs.open(api, source.source, schedule)
    api.onDispose(() => jobs.close())
    const plans = planTimers(api.settings.get<TimerSettings>().timers)
    for (const { timerId, dueAt } of missedOnStart(plans, await api.inbox.read(), source.source, api.clock.now())) await source.missed(TIMER_FIRED_KIND, dueAt, { timerId })
    schedule.replace(plans)
    api.inbox.observe((record) => (isFiredFrom(record, source.source) ? jobs.drain() : undefined))
    await jobs.drain()
    api.settings.onChange(() => schedule.replace(planTimers(api.settings.get<TimerSettings>().timers)))
    const routes = new Hono()
    routes.post('/api/timer/list', zValidator('json', timerContract.queries.list.input, invalidInput), (c) => c.json({ timers: schedule.cards(jobs.lastJobIds()) }))
    api.http.mount(routes, [timerContract])
  },
})
