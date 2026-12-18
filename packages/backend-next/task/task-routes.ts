import { zValidator } from '@hono/zod-validator'
import { Hono } from 'hono'
import { taskContract } from '@onething/contract/task'
import { invalidInput } from '@onething/backend-next/http-server'
import type { TaskTable } from './task-table.js'

export function taskRoutes(tasks: TaskTable): Hono {
  const { commands, queries } = taskContract
  const app = new Hono()
  app.post('/api/task/list', zValidator('json', queries.list.input, invalidInput), async (c) => c.json({ items: await tasks.list(c.req.valid('json')) }))
  app.post('/api/task/describe', zValidator('json', queries.describe.input, invalidInput), async (c) => c.json(await tasks.describe(c.req.valid('json').id)))
  app.post('/api/task/stop', zValidator('json', commands.stop.input, invalidInput), async (c) => c.json(await tasks.stop(c.req.valid('json').id)))
  app.post('/api/task/clear', zValidator('json', commands.clear.input, invalidInput), async (c) => c.json({ removed: await tasks.clear(c.req.valid('json').parentId) }))
  return app
}
