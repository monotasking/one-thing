import { afterEach, describe, expect, it } from 'vitest'
import { Client, Transport, type ContractClient } from '@onething/client-next/client-next'
import { jobContract } from '@onething/contract/job'
import { translateReviewContract } from '@onething/contract/translate-review'
import { defineExtension, type ExtensionDefinition } from '@onething/backend-next/extension'
import { buildWorld, type World } from '../../../session/__tests__/session-world.js'
import { translateReviewExtension } from '../translate-review-extension.js'

let world: World | null = null
afterEach(async () => {
  await world?.dispose()
  world = null
})

interface Clients {
  readonly w: World
  readonly flow: ContractClient<typeof translateReviewContract>
  readonly jobs: ContractClient<typeof jobContract>
  readonly purposes: string[]
}

function purposeWatch(purposes: string[]): ExtensionDefinition {
  return defineExtension({
    manifest: { id: 'purpose-watch', name: 'purpose-watch', version: '0', description: 'purpose-watch' },
    activate(api) { api.stages.observe('request.after', (data) => { purposes.push(data.purpose) }) },
  })
}

async function open(): Promise<Clients> {
  const purposes: string[] = []
  const w = world = await buildWorld({ extensions: [translateReviewExtension, purposeWatch(purposes)], http: true })
  const client = new Client(new Transport({ baseUrl: w.address!.baseUrl, token: w.address!.token }))
  return { w, flow: client.of(translateReviewContract), jobs: client.of(jobContract), purposes }
}

async function waitFor(condition: () => Promise<boolean>, attempts = 400): Promise<void> {
  for (let i = 0; i < attempts; i++) {
    if (await condition()) return
    await new Promise((resolve) => setTimeout(resolve, 5))
  }
  throw new Error('等不到条件成立')
}

async function waitStatus(flow: Clients['flow'], jobId: string, status: string): Promise<void> {
  await waitFor(async () => (await flow.queries.get({ jobId })).status === status)
}

function promptOf(w: World, index: number): string {
  const [message] = w.fake.requests[index].messages
  return message.content.map((part) => (part.kind === 'text' ? part.text : '')).join('')
}

describe('翻译审校扩展', () => {
  it('start → waiting(译文已有、终稿为 null)→ job.confirm 带备注 → completed,终稿是审校输出;两次辅助请求 purpose 不同,审校的 prompt 含原文、译文与备注;job.list 里列得出', async () => {
    const { w, flow, jobs, purposes } = await open()
    const { jobId } = await flow.commands.start({ text: '你好,世界' })
    await waitStatus(flow, jobId, 'waiting')
    const translation = `echo(1): ${promptOf(w, 0)}`
    expect(await flow.queries.get({ jobId })).toEqual({ status: 'waiting', translation, final: null })
    expect(promptOf(w, 0)).toBe('Target language: English\n\n你好,世界')
    expect(w.fake.requests).toHaveLength(1)
    await jobs.commands.confirm({ jobId, note: '保留逗号' })
    await waitStatus(flow, jobId, 'completed')
    const review = promptOf(w, 1)
    expect(review).toContain('你好,世界')
    expect(review).toContain(translation)
    expect(review).toContain('保留逗号')
    expect(await flow.queries.get({ jobId })).toEqual({ status: 'completed', translation, final: `echo(1): ${review}` })
    expect(w.fake.requests.map((request) => request.tools)).toEqual([[], []])
    expect(w.fake.requests[0].system).not.toBe(w.fake.requests[1].system)
    expect(purposes).toEqual([`job:${jobId}/translate`, `job:${jobId}/review`])
    expect((await jobs.queries.list({})).items).toEqual([expect.objectContaining({ id: jobId, title: '翻译审校(English):你好,世界' })])
    expect((await jobs.queries.get({ jobId })).job).toMatchObject({ workflowId: 'translate-review', by: 'ext:translate-review', input: { text: '你好,世界', target: 'English' } })
  })

  it('目标语言:start 给了 target 就用它;没给读设置 translate-review.target,设置改了下一次起的就用新的', async () => {
    const { w, flow } = await open()
    const first = await flow.commands.start({ text: '早上好', target: '日本語' })
    await waitStatus(flow, first.jobId, 'waiting')
    expect(promptOf(w, 0)).toBe('Target language: 日本語\n\n早上好')
    await w.settings.patch('translate-review', { target: 'Deutsch' })
    const second = await flow.commands.start({ text: '晚安' })
    await waitStatus(flow, second.jobId, 'waiting')
    expect(promptOf(w, 1)).toBe('Target language: Deutsch\n\n晚安')
  })

  it('错误码:没有的 Job 答 JOB_NOT_FOUND;别人起的 Job 答 NOT_TRANSLATE_REVIEW_JOB;空原文答 INVALID_INPUT', async () => {
    const { flow, jobs } = await open()
    await expect(flow.queries.get({ jobId: 'ghost' })).rejects.toMatchObject({ code: 'JOB_NOT_FOUND' })
    const { job } = await jobs.commands.start({ workflow: { id: 'translate-review', start: 'w', nodes: { w: { kind: 'wait', on: { kind: 'confirm' }, next: null } } } })
    await expect(flow.queries.get({ jobId: job.id })).rejects.toMatchObject({ code: 'NOT_TRANSLATE_REVIEW_JOB' })
    await expect(flow.commands.start({ text: '' })).rejects.toMatchObject({ code: 'INVALID_INPUT' })
  })
})
