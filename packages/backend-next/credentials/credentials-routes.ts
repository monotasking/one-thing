import { zValidator } from '@hono/zod-validator'
import { Hono } from 'hono'
import { credentialsContract } from '@onething/contract/credentials'
import { invalidInput } from '@onething/backend-next/http-server'
import type { CredentialsPool } from './credentials-pool.js'

const { commands, queries } = credentialsContract

export function credentialsRoutes(pool: CredentialsPool): Hono {
  const app = new Hono()
  app.post('/api/credentials/add', zValidator('json', commands.add.input, invalidInput), async (c) => c.json(await pool.add(c.req.valid('json'))))
  app.post('/api/credentials/remove', zValidator('json', commands.remove.input, invalidInput), async (c) => c.json(await pool.remove(c.req.valid('json').id)))
  app.post('/api/credentials/setDisabled', zValidator('json', commands.setDisabled.input, invalidInput), async (c) => {
    const input = c.req.valid('json')
    return c.json(await pool.setDisabled(input.id, input.disabled))
  })
  app.post('/api/credentials/export', zValidator('json', commands.export.input, invalidInput), async (c) => c.json(await pool.exportWithPassphrase(c.req.valid('json').passphrase)))
  app.post('/api/credentials/import', zValidator('json', commands.import.input, invalidInput), async (c) => {
    const input = c.req.valid('json')
    return c.json(await pool.importWithPassphrase(input.bundle, input.passphrase))
  })
  app.post('/api/credentials/list', zValidator('json', queries.list.input, invalidInput), async (c) => c.json(await pool.list()))
  app.post('/api/credentials/status', zValidator('json', queries.status.input, invalidInput), async (c) => c.json(await pool.status()))
  return app
}
