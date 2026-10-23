import path from 'node:path'
import { backgroundContract } from '@onething/contract/background'
import { sessionContract } from '@onething/contract/session'
import type { SignalPayload, StreamFrame } from '@onething/contract/contract-define'
import { flagString, flagStrings, flagValue, type ParsedArgs } from './cli-next-args.js'
import { connect } from './cli-next-connect.js'
import { printJson, usage } from './cli-next-output.js'

const TOOL_OUTPUT: keyof typeof sessionContract.signals = 'tool.output'

const BACKGROUND_OUTPUT: keyof typeof backgroundContract.signals = 'background.output'

type ToolOutput = SignalPayload<typeof sessionContract, 'tool.output'>

type BackgroundOutput = SignalPayload<typeof backgroundContract, 'background.output'>

export async function runChat(args: ParsedArgs): Promise<number> {
  const text = args.positional.slice(1).join(' ')
  if (text.length === 0) throw usage('chat [--session <id>] [--coding [--workdir <dir>]] [--title <标题>] [--space <空间 id>] [--answer allow|deny|always] [--attach <file>]... "要说的话"(缺省建 chat 会话;--coding 或 --workdir 建 coding 会话,工作目录缺省当前目录;--space 是新会话落在哪个空间,缺省 default;--attach 可给多次,相对路径按当前目录解析)')
  const attachments = flagStrings(args.flags, 'attach').map((file) => ({ path: path.resolve(file) }))
  const { client } = await connect(args.storeRoot)
  const session = client.of(sessionContract)
  let sessionId = flagString(args.flags, 'session')
  if (sessionId === undefined) {
    const coding = args.flags.coding !== undefined || args.flags.workdir !== undefined
    const workdir = path.resolve(flagString(args.flags, 'workdir') ?? process.cwd())
    const title = flagString(args.flags, 'title')
    const spaceId = flagValue(args.flags, 'space')
    sessionId = (await session.commands.create({ ...(coding ? { kind: 'coding', workdir } : { kind: 'chat' }), ...(title === undefined ? {} : { title }), ...(spaceId === undefined ? {} : { spaceId }) })).id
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
  const unfinishedLines = new Set<string>()
  const pump = (async () => {
    for await (const frame of frames) {
      if (frame.kind === 'ready') continue
      if (frame.kind === 'signal' && (frame.payload as { sessionId?: string }).sessionId !== sessionId) continue
      if (frame.kind === 'signal' && frame.name === TOOL_OUTPUT) {
        const output = frame.payload as ToolOutput
        showLiveOutput(output.toolCallId, output.text, unfinishedLines)
        continue
      }
      if (frame.kind === 'signal' && frame.name === BACKGROUND_OUTPUT) {
        const output = frame.payload as BackgroundOutput
        showLiveOutput(`bg-${output.number}`, output.text, unfinishedLines)
        continue
      }
      if (frame.kind === 'record' && (frame.record as { type: string }).type === 'toolCall/result') endLiveOutput((frame.record as { data: { id: string } }).data.id, unfinishedLines)
      printJson(frame)
      if (frame.kind !== 'record') continue
      const record = frame.record as { type: string; data: Record<string, unknown> }
      if (record.type === 'permission/asked' && (answer === 'allow' || answer === 'deny' || answer === 'always')) {
        await session.commands.respondPermission({ sessionId: sessionId as string, requestId: record.data.requestId as string, decision: answer })
      }
      if (record.type === 'run/end' && runId !== null && record.data.runId === runId) return
      if (record.type === 'run/rejected' && runId !== null && record.data.runId === runId) return
    }
  })()
  const sent = await session.commands.send({ sessionId, text, ...(attachments.length === 0 ? {} : { attachments }) })
  runId = sent.runId
  printJson({ kind: 'sent', ...sent })
  await pump
  controller.abort()
  if (unfinishedLines.size > 0) process.stderr.write('\n')
  process.off('SIGINT', onInterrupt)
  return aborting ? 130 : 0
}

function showLiveOutput(key: string, text: string, unfinishedLines: Set<string>): void {
  process.stderr.write(text)
  if (text.endsWith('\n')) unfinishedLines.delete(key)
  else unfinishedLines.add(key)
}

function endLiveOutput(key: string, unfinishedLines: Set<string>): void {
  if (unfinishedLines.delete(key)) process.stderr.write('\n')
}

export type { StreamFrame }
