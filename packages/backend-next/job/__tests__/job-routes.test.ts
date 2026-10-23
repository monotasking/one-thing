import { afterEach, describe, expect, it } from 'vitest'
import { Client, Transport, type ContractClient } from '@onething/client-next/client-next'
import { OPENAPI_PATH, type StreamFrame } from '@onething/contract/contract-define'
import { jobContract } from '@onething/contract/job'
import type { SealedJobRecord } from '@onething/contract/job-records'
import { defineExtension, type ExtensionDefinition } from '@onething/backend-next/extension'
import { buildWorld, type World } from '../../session/__tests__/session-world.js'

let world: World | null = null
afterEach(async () => {
  await world?.dispose()
  world = null
})

async function waitFor(condition: () => Promise<boolean>, attempts = 400): Promise<void> {
  for (let i = 0; i < attempts; i++) {
    if (await condition()) return
    await new Promise((resolve) => setTimeout(resolve, 5))
  }
  throw new Error('等不到条件成立')
}

async function openClient(extensions: ExtensionDefinition[] = []): Promise<{ w: World; client: Client; jobs: ContractClient<typeof jobContract> }> {
  const w = world = await buildWorld({ http: true, extensions })
  const address = w.address!
  const client = new Client(new Transport({ baseUrl: address.baseUrl, token: address.token }))
  return { w, client, jobs: client.of(jobContract) }
}

describe('job 契约经 HTTP', () => {
  it('start → get(折出的状态 + 最近的记录)→ list 卡片 → confirm → completed;已结束的再暂停答 JOB_NOT_PAUSABLE', async () => {
    const { jobs } = await openClient()
    const { job } = await jobs.commands.start({
      workflow: { id: 'over-http', start: 'ask', nodes: { ask: { kind: 'call', prompt: '{{input.q}}', next: 'ok' }, ok: { kind: 'wait', on: { kind: 'confirm' }, next: null } } },
      input: { q: '问一句' },
      title: '经 HTTP 起的',
    })
    expect(job).toMatchObject({ title: '经 HTTP 起的', status: 'running' })
    await waitFor(async () => (await jobs.queries.list({})).items[0]?.status === 'waiting')
    const detail = await jobs.queries.get({ jobId: job.id, limit: 3 })
    expect(detail.job).toMatchObject({ id: job.id, status: 'waiting', currentNodeId: 'ok', outputs: { ask: 'echo(1): 问一句' }, input: { q: '问一句' } })
    expect(detail.records.map((record) => record.type)).toEqual(['job/node-ended', 'job/node-started', 'job/waiting'])
    const page = await jobs.queries.list({})
    expect(page).toEqual({ items: [{ id: job.id, spaceId: 'default', title: '经 HTTP 起的', status: 'waiting', currentNodeId: 'ok', updatedAt: detail.job.updatedAt }], nextCursor: null })
    expect((await jobs.queries.list({ status: 'completed' })).items).toEqual([])
    await jobs.commands.confirm({ jobId: job.id, note: '行' })
    await waitFor(async () => (await jobs.queries.get({ jobId: job.id })).job.status === 'completed')
    expect((await jobs.queries.get({ jobId: job.id })).job.outputs).toEqual({ ask: 'echo(1): 问一句', ok: '行' })
    await expect(jobs.commands.pause({ jobId: job.id })).rejects.toMatchObject({ code: 'JOB_NOT_PAUSABLE' })
  })

  it('错误码:没有的 Job 答 JOB_NOT_FOUND;图有问题答 WORKFLOW_INVALID 带 problems;形状不对答 INVALID_INPUT;OpenAPI 里有 job 的七条路径', async () => {
    const { w, jobs } = await openClient()
    await expect(jobs.queries.get({ jobId: 'ghost' })).rejects.toMatchObject({ code: 'JOB_NOT_FOUND' })
    await expect(jobs.commands.cancel({ jobId: 'ghost' })).rejects.toMatchObject({ code: 'JOB_NOT_FOUND' })
    await expect(jobs.commands.start({ workflow: { id: 'loop', start: 'a', nodes: { a: { kind: 'wait', on: { kind: 'confirm' }, next: 'a' } } } }))
      .rejects.toMatchObject({ code: 'WORKFLOW_INVALID', details: { problems: ['有环:a → a'] } })
    await expect(jobs.commands.start({ workflow: { id: 'x', start: 'a', nodes: { a: { kind: 'fanout', next: null } } } } as never)).rejects.toMatchObject({ code: 'INVALID_INPUT' })
    const response = await fetch(`${w.address!.baseUrl}${OPENAPI_PATH}`, { headers: { authorization: `Bearer ${w.address!.token}` } })
    const paths = Object.keys(((await response.json()) as { paths: Record<string, unknown> }).paths).filter((p) => p.startsWith('/api/job/'))
    expect(paths.sort()).toEqual(['/api/job/cancel', '/api/job/confirm', '/api/job/get', '/api/job/list', '/api/job/pause', '/api/job/resume', '/api/job/start'])
  })

  it('按空间:start 带 spaceId 起在那个空间,list 带 spaceId 只列那个空间的;没有的空间答 SPACE_NOT_FOUND、在删的空间答 SPACE_DELETING,都不起', async () => {
    let release = (): void => undefined
    const held = new Promise<void>((resolve) => { release = resolve })
    const stall = defineExtension({
      manifest: { id: 'stall', name: '拖住', version: '0', description: '测试用:删空间时在扩展作用域那一步等测试放行' },
      async activate(api) { await api.spaces.each((space) => { space.onDispose(() => held) }) },
    })
    const { w, jobs } = await openClient([stall])
    const hold = { id: 'hold', start: 'a', nodes: { a: { kind: 'wait' as const, on: { kind: 'confirm' as const }, next: null } } }
    await w.spaces.create({ id: 'work', name: '工作' })
    const { job } = await jobs.commands.start({ workflow: hold, spaceId: 'work' })
    const home = (await jobs.commands.start({ workflow: hold })).job
    expect([job.spaceId, home.spaceId]).toEqual(['work', 'default'])
    expect((await jobs.queries.list({ spaceId: 'work' })).items.map((card) => card.id)).toEqual([job.id])
    await expect(jobs.commands.start({ workflow: hold, spaceId: 'nowhere' })).rejects.toMatchObject({ code: 'SPACE_NOT_FOUND' })
    const deleting = w.spaces.delete('work')
    await waitFor(async () => w.spaces.get('work')?.deleting === true)
    await expect(jobs.commands.start({ workflow: hold, spaceId: 'work' })).rejects.toMatchObject({ code: 'SPACE_DELETING' })
    release()
    await deleting
    expect((await jobs.queries.list({})).items.map((card) => card.id).sort()).toEqual([job.id, home.id].sort())
  })

  it('Job 账本的每条记录经 /api/stream 推一帧 job({ jobId, record }):从 ledger/opened 到 job/ended 按 seq 排,与 job.get 的记录逐条相等', async () => {
    const { client, jobs } = await openClient()
    const controller = new AbortController()
    const frames: Array<Extract<StreamFrame, { readonly kind: 'job' }>> = []
    const seen = { ready: false }
    const streaming = (async () => {
      for await (const frame of client.transport.stream({ signal: controller.signal })) {
        if (frame.kind === 'ready') seen.ready = true
        if (frame.kind !== 'job') continue
        frames.push(frame)
        if ((frame.record as SealedJobRecord).type === 'job/ended') break
      }
    })()
    await waitFor(async () => seen.ready)
    const { job } = await jobs.commands.start({ workflow: { id: 'streamed', start: 'ok', nodes: { ok: { kind: 'wait', on: { kind: 'confirm' }, next: null } } } })
    await waitFor(async () => (await jobs.queries.get({ jobId: job.id })).job.status === 'waiting')
    await jobs.commands.confirm({ jobId: job.id })
    await streaming
    controller.abort()
    expect(frames.every((frame) => frame.jobId === job.id)).toBe(true)
    const records = frames.map((frame) => frame.record as SealedJobRecord)
    expect(records.map((record) => record.type)).toEqual(['ledger/opened', 'job/created', 'job/node-started', 'job/waiting', 'job/woke', 'job/node-ended', 'job/ended'])
    expect(records).toEqual((await jobs.queries.get({ jobId: job.id, limit: 200 })).records)
  })
})
