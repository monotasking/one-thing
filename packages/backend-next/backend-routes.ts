import { zValidator } from '@hono/zod-validator'
import { Hono } from 'hono'
import { backendContract } from '@onething/contract/backend'
import { invalidInput } from '@onething/backend-next/http-server'
import type { Backend } from './backend.js'

export function backendRoutes(backend: Backend, onShutdownRequested: (() => void) | undefined): Hono {
  const app = new Hono()
  app.post('/api/backend/status', zValidator('json', backendContract.queries.status.input, invalidInput), (c) => c.json({
    pid: process.pid,
    startedAt: backend.startedAt,
    storeRoot: backend.storage.root,
    sessionsRoot: backend.storage.pathOf('sessions'),
    extensions: backend.host.list(),
    contracts: backend.http.contracts().map((contract) => contract.id),
  }))
  app.post('/api/backend/shutdown', zValidator('json', backendContract.commands.shutdown.input, invalidInput), (c) => {
    onShutdownRequested?.()
    return c.json({ ok: true as const })
  })
  return app
}
