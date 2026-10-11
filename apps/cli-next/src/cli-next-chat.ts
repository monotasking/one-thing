import { sessionContract } from '@onething/contract/session'
import type { StreamFrame } from '@onething/contract/contract-define'
import { flagString, type ParsedArgs } from './cli-next-args.js'
import { connect } from './cli-next-connect.js'
import { printJson, usage } from './cli-next-output.js'

export async function runChat(args: ParsedArgs): Promise<number> {
  const text = args.positional.slice(1).join(' ')
  if (text.length === 0) throw usage('chat [--session <id> | --new] [--workdir <dir>] [--answer allow|deny] "要说的话"')
  const { client } = await connect(args.storeRoot)
  const session = client.of(sessionContract)
  let sessionId = flagString(args.flags, 'session')
  if (sessionId === undefined) {
    const workdir = flagString(args.flags, 'workdir') ?? process.cwd()
    const title = flagString(args.flags, 'title')
    sessionId = (await session.commands.create({ workdir, ...(title === undefined ? {} : { title }) })).id
    printJson({ kind: 'session', sessionId })
  }
  const answer = flagString(args.flags, 'answer')
  const before = await session.queries.get({ sessionId })
  const controller = new AbortController()
  let runId: string | null = null
  let aborting = false
  const onInterrupt = (): void => {
    if (aborting) return
    aborting = true
    void session.commands.abort({ sessionId: sessionId as string })
  }
  process.on('SIGINT', onInterrupt)
  const frames = client.transport.stream({ signal: controller.signal, sessionId, after: before.lastSeq })
  const pump = (async () => {
    for await (const frame of frames) {
      if (frame.kind === 'ready') continue
      if (frame.kind === 'signal' && (frame.payload as { sessionId?: string }).sessionId !== sessionId) continue
      printJson(frame)
      if (frame.kind !== 'record') continue
      const record = frame.record as { type: string; data: Record<string, unknown> }
      if (record.type === 'permission/asked' && (answer === 'allow' || answer === 'deny')) {
        await session.commands.respondPermission({ sessionId: sessionId as string, requestId: record.data.requestId as string, decision: answer })
      }
      if (record.type === 'run/end' && runId !== null && record.data.runId === runId) return
      if (record.type === 'run/rejected' && runId !== null && record.data.runId === runId) return
    }
  })()
  const sent = await session.commands.send({ sessionId, text })
  runId = sent.runId
  printJson({ kind: 'sent', ...sent })
  await pump
  controller.abort()
  process.off('SIGINT', onInterrupt)
  return aborting ? 130 : 0
}

export type { StreamFrame }
