import { zValidator } from '@hono/zod-validator'
import { Hono } from 'hono'
import { terminalContract } from '@onething/contract/terminal'
import { invalidInput } from '@onething/backend-next/extension'
import type { TerminalRegistry } from './terminal-registry.js'

const { commands, queries } = terminalContract

export function terminalRoutes(terminals: TerminalRegistry): Hono {
  const routes = new Hono()
  routes.post('/api/terminal/open', zValidator('json', commands.open.input, invalidInput), async (c) => c.json(await terminals.open(c.req.valid('json'))))
  routes.post('/api/terminal/write', zValidator('json', commands.write.input, invalidInput), (c) => {
    const input = c.req.valid('json')
    terminals.write(input.terminalId, input.data)
    return c.json({ ok: true as const })
  })
  routes.post('/api/terminal/resize', zValidator('json', commands.resize.input, invalidInput), (c) => {
    const input = c.req.valid('json')
    return c.json(terminals.resize(input.terminalId, input.cols, input.rows))
  })
  routes.post('/api/terminal/close', zValidator('json', commands.close.input, invalidInput), async (c) => c.json(await terminals.close(c.req.valid('json').terminalId)))
  routes.post('/api/terminal/list', zValidator('json', queries.list.input, invalidInput), (c) => c.json({ items: terminals.list() }))
  routes.post('/api/terminal/replay', zValidator('json', queries.replay.input, invalidInput), (c) => {
    const input = c.req.valid('json')
    return c.json(terminals.replay(input.terminalId, input.afterSeq ?? 0))
  })
  return routes
}
