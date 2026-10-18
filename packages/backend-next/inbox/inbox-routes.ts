import { zValidator } from '@hono/zod-validator'
import { Hono } from 'hono'
import { inboxContract } from '@onething/contract/inbox'
import type { SealedInboxRecord } from '@onething/contract/inbox-records'
import { clampPageLimit, type Page } from '@onething/contract/shapes'
import { invalidInput } from '@onething/backend-next/http-server'
import type { Inbox } from './inbox-ledger.js'

export function inboxRoutes(inbox: Inbox): Hono {
  const app = new Hono()
  app.post('/api/inbox/list', zValidator('json', inboxContract.queries.list.input, invalidInput), async (c) => {
    const input = c.req.valid('json')
    return c.json(pageOf(await inbox.read({ after: input.after ?? 0 }), clampPageLimit(input.limit)))
  })
  return app
}

function pageOf(records: readonly SealedInboxRecord[], limit: number): Page<SealedInboxRecord> {
  const items = records.slice(0, limit)
  return { items, nextCursor: records.length > limit ? String(items[items.length - 1].seq) : null }
}
