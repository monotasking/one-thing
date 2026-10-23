import { zValidator } from '@hono/zod-validator'
import { Hono } from 'hono'
import { jobContract } from '@onething/contract/job'
import { invalidInput } from '@onething/backend-next/http-server'
import { jobCardOf } from './job-index.js'
import type { Spaces } from '@onething/backend-next/space'
import type { JobRunner } from './job-runner.js'

const { commands, queries } = jobContract

export function jobRoutes(runner: JobRunner, spaces: Pick<Spaces, 'resolveLive'>): Hono {
  const app = new Hono()
  app.post('/api/job/start', zValidator('json', commands.start.input, invalidInput), async (c) => {
    const input = c.req.valid('json')
    const job = await runner.commands.start(input.workflow, input.input, {
      by: 'user', spaceId: spaces.resolveLive(input.spaceId), ...(input.title === undefined ? {} : { title: input.title }), ...(input.dedupeKey === undefined ? {} : { dedupeKey: input.dedupeKey }),
    })
    return c.json({ job: jobCardOf(job) })
  })
  app.post('/api/job/pause', zValidator('json', commands.pause.input, invalidInput), async (c) => c.json({ job: jobCardOf(await runner.commands.pause(c.req.valid('json').jobId, 'user')) }))
  app.post('/api/job/resume', zValidator('json', commands.resume.input, invalidInput), async (c) => c.json({ job: jobCardOf(await runner.commands.resume(c.req.valid('json').jobId, 'user')) }))
  app.post('/api/job/cancel', zValidator('json', commands.cancel.input, invalidInput), async (c) => c.json({ job: jobCardOf(await runner.commands.cancel(c.req.valid('json').jobId, 'user')) }))
  app.post('/api/job/confirm', zValidator('json', commands.confirm.input, invalidInput), async (c) => {
    const input = c.req.valid('json')
    return c.json({ job: jobCardOf(await runner.commands.confirm(input.jobId, input.note)) })
  })
  app.post('/api/job/get', zValidator('json', queries.get.input, invalidInput), async (c) => {
    const input = c.req.valid('json')
    return c.json(await runner.get(input.jobId, input.limit))
  })
  app.post('/api/job/list', zValidator('json', queries.list.input, invalidInput), (c) => c.json(runner.list(c.req.valid('json'))))
  return app
}
