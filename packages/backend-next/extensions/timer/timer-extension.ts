import { zValidator } from '@hono/zod-validator'
import { Hono } from 'hono'
import { timerContract } from '@onething/contract/timer'
import { defineExtension, invalidInput } from '@onething/backend-next/extension'
import { TIMER_FIRED_KIND, TimerSchedule, missedOnStart } from './timer-schedule.js'
import { TIMER_SETTINGS_VERSION, planTimers, timerSettingsSchema, type TimerSettings } from './timer-settings.js'

export const timerExtension = defineExtension({
  manifest: {
    id: 'timer',
    name: '定时器',
    version: '0.0.0',
    description: '定时器事件源:设置 timer.timers 里每条五段 cron(时区缺省本机)到点就往收件账本记一条 fired { timerId, scheduledAt }(去重键 timerId@scheduledAt,重启重算到同一个到点不重复);停机期间错过的到点不补发,激活时每条定时器只记一条 missed { timerId }(最近那个错过的到点),醒来晚了跳过的到点同样只记一条 missed;设置改了当场重排;timer.list 列每条的下一次到点与问题,有问题的条目跳过、不挡别的。',
    settings: { version: TIMER_SETTINGS_VERSION, schema: timerSettingsSchema },
  },
  async activate(api) {
    const source = api.inbox.registerSource()
    const schedule = new TimerSchedule(api, source)
    api.onDispose(() => schedule.stop())
    const plans = planTimers(api.settings.get<TimerSettings>().timers)
    for (const { timerId, dueAt } of missedOnStart(plans, await api.inbox.read(), source.source, api.clock.now())) await source.missed(TIMER_FIRED_KIND, dueAt, { timerId })
    schedule.replace(plans)
    api.settings.onChange(() => schedule.replace(planTimers(api.settings.get<TimerSettings>().timers)))
    const routes = new Hono()
    routes.post('/api/timer/list', zValidator('json', timerContract.queries.list.input, invalidInput), (c) => c.json({ timers: schedule.cards() }))
    api.http.mount(routes, [timerContract])
  },
})
