import { zValidator } from '@hono/zod-validator'
import { Hono } from 'hono'
import { credentialsContract } from '@onething/contract/credentials'
import { invalidInput } from '@onething/backend-next/http-server'
import type { CredentialsBalance } from './credentials-balance.js'
import type { CredentialsLogin } from './credentials-login.js'
import type { CredentialsPool } from './credentials-pool.js'

const { commands, queries } = credentialsContract

export function credentialsRoutes(pool: CredentialsPool, logins: CredentialsLogin, balances: CredentialsBalance): Hono {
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
  app.post('/api/credentials/login', zValidator('json', commands.login.input, invalidInput), async (c) => {
    const input = c.req.valid('json')
    return c.json(await logins.start(input.providerId, input.credentialId))
  })
  app.post('/api/credentials/loginComplete', zValidator('json', commands.loginComplete.input, invalidInput), async (c) => {
    const input = c.req.valid('json')
    return c.json(await logins.complete(input.flowId, input.callbackUrl))
  })
  app.post('/api/credentials/loginCancel', zValidator('json', commands.loginCancel.input, invalidInput), async (c) => c.json(logins.cancel(c.req.valid('json').flowId)))
  app.post('/api/credentials/logout', zValidator('json', commands.logout.input, invalidInput), async (c) => c.json(await logins.logout(c.req.valid('json').id)))
  app.post('/api/credentials/list', zValidator('json', queries.list.input, invalidInput), async (c) => c.json(await pool.list()))
  app.post('/api/credentials/status', zValidator('json', queries.status.input, invalidInput), async (c) => c.json(await pool.status()))
  app.post('/api/credentials/logins', zValidator('json', queries.logins.input, invalidInput), async (c) => c.json(logins.rows()))
  app.post('/api/credentials/oauthProviders', zValidator('json', queries.oauthProviders.input, invalidInput), async (c) => c.json(logins.providers()))
  app.post('/api/credentials/balance', zValidator('json', queries.balance.input, invalidInput), async (c) => c.json(await balances.check(c.req.valid('json').credentialId)))
  return app
}
