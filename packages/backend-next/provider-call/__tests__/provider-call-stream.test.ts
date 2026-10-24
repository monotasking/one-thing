import { afterEach, describe, expect, it } from 'vitest'
import { Client, Transport } from '@onething/client-next/client-next'
import type { StreamFrame } from '@onething/contract/contract-define'
import { sessionContract } from '@onething/contract/session'
import type { SealedSessionRecord } from '@onething/contract/session-records'
import type { PartChunk } from '@onething/contract/stages'
import { defineExtension } from '@onething/backend-next/extension'
import { SIGNAL_BATCH_MS } from '@onething/backend-next/signal'
import { buildWorld, type World } from '../../session/__tests__/session-world.js'
import { PART_CHUNK_SIGNAL, type PartChunkSignal } from '../provider-call-stream.js'

let world: World | null = null
afterEach(async () => {
  await world?.dispose()
  world = null
})

const PACE_MS = 5

function streamText(chars: number): string {
  return '0123456789'.repeat(Math.ceil(chars / 10)).slice(0, chars)
}

function transportOf(w: World): Transport {
  if (w.address === null) throw new Error('no http')
  return new Transport({ baseUrl: w.address.baseUrl, token: w.address.token })
}

function openStream(w: World, frames: StreamFrame[]): { close(): Promise<void> } {
  const controller = new AbortController()
  const reading = (async () => {
    try {
      for await (const frame of transportOf(w).stream({ signal: controller.signal })) frames.push(frame)
    } catch (err) {
      if (!controller.signal.aborted) throw err
    }
  })()
  return {
    close: async () => {
      controller.abort()
      await reading
    },
  }
}

function recordOf(frame: StreamFrame): SealedSessionRecord | null {
  return frame.kind === 'record' ? (frame.record as SealedSessionRecord) : null
}

function chunkOf(frame: StreamFrame, runId: string): PartChunkSignal | null {
  if (frame.kind !== 'signal' || frame.name !== PART_CHUNK_SIGNAL) return null
  const chunk = frame.payload as PartChunkSignal
  return chunk.runId === runId ? chunk : null
}

function chunksOf(frames: readonly StreamFrame[], runId: string): PartChunkSignal[] {
  return frames.flatMap((frame) => chunkOf(frame, runId) ?? [])
}

function partEndAt(frames: readonly StreamFrame[]): number {
  return frames.findIndex((frame) => recordOf(frame)?.type === 'part/end')
}

function lastChunkAt(frames: readonly StreamFrame[], runId: string): number {
  return frames.reduce((last, frame, index) => (chunkOf(frame, runId) === null ? last : index), -1)
}

async function drive(w: World, until: () => boolean, limit = 2_000): Promise<void> {
  for (let step = 0; step < limit; step++) {
    if (until()) return
    w.clock.advance(PACE_MS)
    await new Promise((resolve) => setTimeout(resolve, 1))
  }
  throw new Error('拨了钟也等不到条件成立')
}

async function waitFor(condition: () => boolean, attempts = 400): Promise<void> {
  for (let i = 0; i < attempts; i++) {
    if (condition()) return
    await new Promise((resolve) => setTimeout(resolve, 5))
  }
  throw new Error('等不到条件成立')
}

describe('part.chunk 源头 16ms 合批', () => {
  it('假服务商一字一段连吐 50 段:推出去的帧明显少于 50、拼起来与原文逐字相等、seq 从 1 递增;块的最后一帧先于它的 part/end 记录到达同一条流;逐段观察者照旧逐段拿到 50 段', async () => {
    const observed: PartChunk[] = []
    world = await buildWorld({
      http: true,
      extensions: [defineExtension({
        manifest: { id: 'chunk-watcher', name: '逐段观察', version: '0', description: '' },
        activate: (api) => { api.stages.observe('part.chunk', (chunk) => { observed.push(chunk) }) },
      })],
    })
    const frames: StreamFrame[] = []
    const stream = openStream(world, frames)
    await waitFor(() => frames.some((frame) => frame.kind === 'ready'))
    const session = await world.sessions.create({ id: 'batched' })
    const sent = await session.send({ text: `!stream 50 ${PACE_MS}` })
    await drive(world, () => frames.some((frame) => recordOf(frame)?.type === 'run/end'))
    await stream.close()

    const chunks = chunksOf(frames, sent.runId)
    expect(chunks.length).toBeGreaterThan(1)
    expect(chunks.length).toBeLessThanOrEqual(Math.ceil((50 * PACE_MS) / SIGNAL_BATCH_MS) + 2)
    expect(chunks.map((chunk) => chunk.text).join('')).toBe(streamText(50))
    expect(chunks.map((chunk) => chunk.seq)).toEqual(chunks.map((_, index) => index + 1))
    expect(chunks.every((chunk) => chunk.sessionId === 'batched' && chunk.requestIndex === 0 && chunk.partIndex === 0 && chunk.kind === 'text')).toBe(true)
    expect(lastChunkAt(frames, sent.runId)).toBeLessThan(partEndAt(frames))
    expect(recordOf(frames[partEndAt(frames)])?.data).toMatchObject({ partIndex: 0, content: streamText(50) })

    await waitFor(() => observed.length === 50)
    expect(observed.map((chunk) => chunk.text)).toEqual([...streamText(50)])
    expect(observed.map((chunk) => chunk.seq)).toEqual(observed.map((_, index) => index + 1))
  })

  it('流式中途读 inFlight:块的文字是已经发出去的那些、seq 是最后一批的;晚连上的客户端拿它再接上 seq 更大的帧,拼起来就是全文;收场后 inFlight 为 null', async () => {
    world = await buildWorld({ http: true })
    const current = world
    const session = await world.sessions.create({ id: 'resume' })
    const sent = await session.send({ text: `!stream 40 ${PACE_MS}` })
    await drive(world, () => (current.models.inFlight(sent.runId)[0]?.seq ?? 0) >= 2)
    current.clock.advance(PACE_MS)
    await new Promise((resolve) => setTimeout(resolve, 1))

    const frames: StreamFrame[] = []
    const stream = openStream(world, frames)
    await waitFor(() => frames.some((frame) => frame.kind === 'ready'))
    const queries = new Client(transportOf(world)).of(sessionContract).queries
    const snapshot = await queries.inFlight({ sessionId: 'resume' })
    expect(snapshot).toMatchObject({ runId: sent.runId, parts: [{ requestIndex: 0, partIndex: 0, kind: 'text' }] })
    const part = snapshot!.parts[0]
    expect(part.seq).toBeGreaterThanOrEqual(2)
    expect(part.text.length).toBeGreaterThan(0)
    expect(part.text.length).toBeLessThan(40)
    expect(part.text).toBe(streamText(40).slice(0, part.text.length))

    await drive(world, () => frames.some((frame) => recordOf(frame)?.type === 'run/end'))
    await stream.close()
    const later = chunksOf(frames, sent.runId).filter((chunk) => chunk.seq > part.seq)
    expect(later.length).toBeGreaterThan(0)
    expect(later[0].seq).toBe(part.seq + 1)
    expect(part.text + later.map((chunk) => chunk.text).join('')).toBe(streamText(40))
    expect(await queries.inFlight({ sessionId: 'resume' })).toBeNull()
  })

  it('中止时先把攒着没发的文字发出去再记 part/end:帧拼起来等于 part/end 里截断的正文,最后一帧在 part/end 之前', async () => {
    world = await buildWorld({ http: true })
    const current = world
    const frames: StreamFrame[] = []
    const stream = openStream(world, frames)
    await waitFor(() => frames.some((frame) => frame.kind === 'ready'))
    const session = await world.sessions.create({ id: 'aborted' })
    const sent = await session.send({ text: `!stream 60 ${PACE_MS}` })
    await drive(world, () => (current.models.inFlight(sent.runId)[0]?.seq ?? 0) >= 1)
    current.clock.advance(PACE_MS)
    await new Promise((resolve) => setTimeout(resolve, 1))
    expect(session.abort('user')).toBe(true)
    expect((await session.idle())?.outcome).toBe('aborted')
    await waitFor(() => frames.some((frame) => recordOf(frame)?.type === 'run/end'))
    await stream.close()

    const partEnd = recordOf(frames[partEndAt(frames)])
    expect(partEnd?.data).toMatchObject({ partIndex: 0, truncated: true })
    const truncated = (partEnd?.data as { content: string }).content
    expect(truncated.length).toBeGreaterThan(0)
    expect(truncated.length).toBeLessThan(60)
    expect(chunksOf(frames, sent.runId).map((chunk) => chunk.text).join('')).toBe(truncated)
    expect(lastChunkAt(frames, sent.runId)).toBeLessThan(partEndAt(frames))
  })
})
