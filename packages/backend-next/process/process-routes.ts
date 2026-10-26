import { zValidator } from '@hono/zod-validator'
import { Hono } from 'hono'
import { backgroundContract } from '@onething/contract/background'
import { invalidInput } from '@onething/backend-next/http-server'
import type { BackgroundCommands } from './process-background.js'

export function backgroundRoutes(background: BackgroundCommands): Hono {
  const { commands, queries } = backgroundContract
  const app = new Hono()
  app.post('/api/background/list', zValidator('json', queries.list.input, invalidInput), (c) => c.json({ items: background.list(c.req.valid('json').sessionId) }))
  app.post('/api/background/stop', zValidator('json', commands.stop.input, invalidInput), async (c) => {
    const input = c.req.valid('json')
    return c.json(await background.stop(input.sessionId, input.number))
  })
  app.post('/api/background/clear', zValidator('json', commands.clear.input, invalidInput), async (c) => {
    const input = c.req.valid('json')
    return c.json(await background.clear(input.sessionId, input.exitedOnly === true))
  })
  return app
}
