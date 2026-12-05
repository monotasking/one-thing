import { zValidator } from '@hono/zod-validator'
import { Hono } from 'hono'
import { navigateContract } from '@onething/contract/navigate'
import { invalidInput } from '@onething/backend-next/extension'
import type { NavigateDesk } from './navigate-desk.js'

const { commands, queries } = navigateContract

/** 契约里的每一条命令 / 查询各一行(与 `terminal-routes` 同一形)。 */
export function navigateRoutes(desk: NavigateDesk): Hono {
  const routes = new Hono()
  routes.post('/api/navigate/hello', zValidator('json', commands.hello.input, invalidInput), (c) => c.json(desk.hello(c.req.valid('json'))))
  routes.post('/api/navigate/bye', zValidator('json', commands.bye.input, invalidInput), (c) => c.json(desk.bye(c.req.valid('json'))))
  routes.post('/api/navigate/facts', zValidator('json', commands.facts.input, invalidInput), (c) => c.json(desk.facts(c.req.valid('json'))))
  routes.post('/api/navigate/report', zValidator('json', commands.report.input, invalidInput), (c) => c.json(desk.report(c.req.valid('json'))))
  routes.post('/api/navigate/back', zValidator('json', commands.back.input, invalidInput), async (c) => c.json(await desk.ask('back', c.req.valid('json').clientId)))
  routes.post('/api/navigate/forward', zValidator('json', commands.forward.input, invalidInput), async (c) => c.json(await desk.ask('forward', c.req.valid('json').clientId)))
  routes.post('/api/navigate/current', zValidator('json', queries.current.input, invalidInput), (c) => c.json(desk.current(c.req.valid('json').clientId)))
  routes.post('/api/navigate/clients', zValidator('json', queries.clients.input, invalidInput), (c) => c.json({ items: desk.list() }))
  return routes
}
