import { zValidator } from '@hono/zod-validator'
import { Hono } from 'hono'
import { settingsContract } from '@onething/contract/settings'
import { invalidInput } from '@onething/backend-next/http-server'
import type { Settings } from './settings-file.js'

export function settingsRoutes(settings: Settings): Hono {
  const app = new Hono()
  app.post('/api/settings/list', zValidator('json', settingsContract.queries.list.input, invalidInput), (c) => c.json(settings.list()))
  app.post('/api/settings/get', zValidator('json', settingsContract.queries.get.input, invalidInput), (c) => c.json(settings.describe(c.req.valid('json').id)))
  app.post('/api/settings/patch', zValidator('json', settingsContract.commands.patch.input, invalidInput), async (c) => {
    const input = c.req.valid('json')
    return c.json(await settings.patch(input.id, input.patch))
  })
  return app
}
