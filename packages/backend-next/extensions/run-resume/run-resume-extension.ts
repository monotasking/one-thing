import { zValidator } from '@hono/zod-validator'
import { Hono } from 'hono'
import { runResumeContract } from '@onething/contract/run-resume'
import { defineExtension, invalidInput } from '@onething/backend-next/extension'
import { RunResumeBookings, endsBooking } from './run-resume-bookings.js'

export const runResumeExtension = defineExtension({
  manifest: {
    id: 'run-resume',
    name: '接着做',
    texts: ['run-resume.md'],
    version: '0.0.0',
    description: '一轮出错停下以后让会话接着做:往里发一句「接着做」(来源 ext:run-resume),现在发(runResume.now)或约在一个时刻发(runResume.book,额度恢复的时候用)。约好的落盘,重启接着等、错过补上;这个会话又跑了别的、换了模型、归档或删掉就作废',
    storage: { kinds: ['truth'] },
  },
  async activate(api) {
    const bookings = await RunResumeBookings.open(api)
    api.onDispose(() => bookings.close())
    api.sessions.observe(async ({ sessionId, record, inherited }) => {
      if (inherited !== true && endsBooking(record)) await bookings.cancel([sessionId])
    })
    const { commands, queries } = runResumeContract
    const routes = new Hono()
    routes.post('/api/runResume/list', zValidator('json', queries.list.input, invalidInput), (c) => c.json({ bookings: bookings.list() }))
    routes.post('/api/runResume/now', zValidator('json', commands.now.input, invalidInput), async (c) => c.json({ resumed: await bookings.resume(c.req.valid('json').sessionIds) }))
    routes.post('/api/runResume/book', zValidator('json', commands.book.input, invalidInput), async (c) => {
      const { sessionIds, at } = c.req.valid('json')
      return c.json({ bookings: await bookings.book(sessionIds, at) })
    })
    routes.post('/api/runResume/cancel', zValidator('json', commands.cancel.input, invalidInput), async (c) => c.json({ cancelled: await bookings.cancel(c.req.valid('json').sessionIds) }))
    api.http.mount(routes, [runResumeContract])
  },
})
