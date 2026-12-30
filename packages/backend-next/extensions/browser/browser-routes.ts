import { zValidator } from '@hono/zod-validator'
import { Hono } from 'hono'
import { browserContract } from '@onething/contract/browser'
import { invalidInput } from '@onething/backend-next/extension'
import type { BrowserDesk } from './browser-desk.js'

const { commands, queries } = browserContract

export function browserRoutes(desk: BrowserDesk): Hono {
  const routes = new Hono()
  routes.post('/api/browser/hello', zValidator('json', commands.hello.input, invalidInput), (c) => c.json(desk.hello(c.req.valid('json'))))
  routes.post('/api/browser/bye', zValidator('json', commands.bye.input, invalidInput), (c) => c.json(desk.bye(c.req.valid('json'))))
  routes.post('/api/browser/report', zValidator('json', commands.report.input, invalidInput), (c) => c.json(desk.report(c.req.valid('json'))))
  routes.post('/api/browser/clients', zValidator('json', queries.clients.input, invalidInput), (c) => c.json({ items: desk.list() }))
  return routes
}
