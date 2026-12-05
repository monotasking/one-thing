import { zValidator } from '@hono/zod-validator'
import { Hono } from 'hono'
import { extensionsContract } from '@onething/contract/extensions'
import { invalidInput } from '@onething/backend-next/http-server'
import type { ExtensionHost } from './extension-host.js'

const { commands, queries } = extensionsContract

export function extensionRoutes(host: ExtensionHost): Hono {
  const app = new Hono()
  app.post('/api/extensions/enable', zValidator('json', commands.enable.input, invalidInput), async (c) => c.json(await host.enable(c.req.valid('json').id)))
  app.post('/api/extensions/list', zValidator('json', queries.list.input, invalidInput), (c) => c.json(host.list()))
  app.post('/api/extensions/timings', zValidator('json', queries.timings.input, invalidInput), (c) => c.json(host.timingRows()))
  return app
}
