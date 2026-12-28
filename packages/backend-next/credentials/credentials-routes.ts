import { zValidator } from '@hono/zod-validator'
import { Hono } from 'hono'
import { credentialsContract } from '@onething/contract/credentials'
import { invalidInput } from '@onething/backend-next/http-server'
import type { Spaces } from '@onething/backend-next/space'
import type { CredentialsBalance } from './credentials-balance.js'
import type { CredentialsLogin } from './credentials-login.js'
import type { CredentialsPools } from './credentials-pools.js'

const { commands, queries } = credentialsContract

export function credentialsRoutes(pools: CredentialsPools, logins: CredentialsLogin, balances: CredentialsBalance, spaces: Pick<Spaces, 'resolveLive'>): Hono {
  const app = new Hono()
  const poolIn = (spaceId: string | undefined) => pools.of(spaces.resolveLive(spaceId))
  app.post('/api/credentials/add', zValidator('json', commands.add.input, invalidInput), async (c) => {
    const { spaceId, ...input } = c.req.valid('json')
    return c.json(await poolIn(spaceId).add(input))
  })
  app.post('/api/credentials/remove', zValidator('json', commands.remove.input, invalidInput), async (c) => {
    const input = c.req.valid('json')
    return c.json(await pools.remove(spaces.resolveLive(input.spaceId), input.id))
  })
  app.post('/api/credentials/setDisabled', zValidator('json', commands.setDisabled.input, invalidInput), async (c) => {
    const input = c.req.valid('json')
    return c.json(await pools.setDisabled(spaces.resolveLive(input.spaceId), input.id, input.disabled))
  })
  app.post('/api/credentials/update', zValidator('json', commands.update.input, invalidInput), async (c) => {
    const { id, spaceId, ...patch } = c.req.valid('json')
    return c.json(await pools.update(spaces.resolveLive(spaceId), id, patch))
  })
  app.post('/api/credentials/reveal', zValidator('json', commands.reveal.input, invalidInput), async (c) => {
    const input = c.req.valid('json')
    return c.json({ secret: await poolIn(input.spaceId).revealApiKey(input.id) })
  })
  app.post('/api/credentials/move', zValidator('json', commands.move.input, invalidInput), async (c) => {
    const input = c.req.valid('json')
    return c.json(await pools.move(spaces.resolveLive(input.spaceId), input.id, input.index))
  })
  app.post('/api/credentials/export', zValidator('json', commands.export.input, invalidInput), async (c) => {
    const input = c.req.valid('json')
    return c.json(await poolIn(input.spaceId).exportWithPassphrase(input.passphrase))
  })
  app.post('/api/credentials/import', zValidator('json', commands.import.input, invalidInput), async (c) => {
    const input = c.req.valid('json')
    return c.json(await poolIn(input.spaceId).importWithPassphrase(input.bundle, input.passphrase))
  })
  app.post('/api/credentials/login', zValidator('json', commands.login.input, invalidInput), async (c) => {
    const input = c.req.valid('json')
    return c.json(await logins.start(spaces.resolveLive(input.spaceId), input.providerId, input.credentialId))
  })
  app.post('/api/credentials/loginComplete', zValidator('json', commands.loginComplete.input, invalidInput), async (c) => {
    const input = c.req.valid('json')
    return c.json(await logins.complete(input.flowId, input.callbackUrl))
  })
  app.post('/api/credentials/loginCancel', zValidator('json', commands.loginCancel.input, invalidInput), async (c) => c.json(logins.cancel(c.req.valid('json').flowId)))
  app.post('/api/credentials/logout', zValidator('json', commands.logout.input, invalidInput), async (c) => {
    const input = c.req.valid('json')
    return c.json(await logins.logout(spaces.resolveLive(input.spaceId), input.id))
  })
  app.post('/api/credentials/list', zValidator('json', queries.list.input, invalidInput), async (c) => c.json(await pools.list(spaces.resolveLive(c.req.valid('json').spaceId))))
  app.post('/api/credentials/status', zValidator('json', queries.status.input, invalidInput), async (c) => c.json(await pools.status(spaces.resolveLive(c.req.valid('json').spaceId))))
  app.post('/api/credentials/logins', zValidator('json', queries.logins.input, invalidInput), async (c) => c.json(logins.rows()))
  app.post('/api/credentials/oauthProviders', zValidator('json', queries.oauthProviders.input, invalidInput), async (c) => c.json(logins.providers()))
  app.post('/api/credentials/balance', zValidator('json', queries.balance.input, invalidInput), async (c) => {
    const input = c.req.valid('json')
    return c.json(await balances.check(spaces.resolveLive(input.spaceId), input.credentialId))
  })
  return app
}
