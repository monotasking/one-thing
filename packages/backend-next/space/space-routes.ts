import { zValidator } from '@hono/zod-validator'
import { Hono } from 'hono'
import { spacesContract } from '@onething/contract/spaces'
import { invalidInput } from '@onething/backend-next/http-server'
import type { Spaces } from './space-registry.js'

const { commands, queries } = spacesContract

export function spaceRoutes(spaces: Spaces): Hono {
  const app = new Hono()
  app.post('/api/spaces/list', zValidator('json', queries.list.input, invalidInput), (c) => c.json(spaces.list()))
  app.post('/api/spaces/create', zValidator('json', commands.create.input, invalidInput), async (c) => c.json(await spaces.create(c.req.valid('json'))))
  app.post('/api/spaces/rename', zValidator('json', commands.rename.input, invalidInput), async (c) => {
    const input = c.req.valid('json')
    return c.json(await spaces.rename(input.spaceId, input.name))
  })
  app.post('/api/spaces/delete', zValidator('json', commands.delete.input, invalidInput), async (c) => {
    await spaces.delete(c.req.valid('json').spaceId)
    return c.json({ deleted: true as const })
  })
  return app
}
