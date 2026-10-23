import { zValidator } from '@hono/zod-validator'
import { Hono } from 'hono'
import { settingsContract } from '@onething/contract/settings'
import { invalidInput } from '@onething/backend-next/http-server'
import type { Spaces } from '@onething/backend-next/space'
import type { Settings } from './settings-file.js'

export function settingsRoutes(settings: Settings, spaces: Pick<Spaces, 'resolveLive'>): Hono {
  const app = new Hono()
  app.post('/api/settings/list', zValidator('json', settingsContract.queries.list.input, invalidInput), (c) => c.json(settings.list(spaces.resolveLive(c.req.valid('json').spaceId))))
  app.post('/api/settings/get', zValidator('json', settingsContract.queries.get.input, invalidInput), (c) => {
    const input = c.req.valid('json')
    return c.json(settings.describe(input.id, spaces.resolveLive(input.spaceId)))
  })
  app.post('/api/settings/patch', zValidator('json', settingsContract.commands.patch.input, invalidInput), async (c) => {
    const input = c.req.valid('json')
    return c.json(await settings.patch(input.id, input.patch, spaces.resolveLive(input.spaceId)))
  })
  return app
}
