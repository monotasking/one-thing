import type { ContractClient } from '@onething/client-next/client-next-client'
import type { JobCard, JobContract } from '@onething/contract/job'
import { foldJob } from '@onething/contract/job-fold'
import type { SealedJobRecord, Workflow } from '@onething/contract/job-records'
import { describe, expect, it } from 'vitest'
import type { NextJobListener, NextReadyListener } from './next-stream'
import { detailOf, NextTasksBackend, orderedNodes, outputText } from './tasks-next'

/** 「任务」面的新后端那一套(10-26):几步按图排、状态折成人看的形、在等你确认的单独一格、动作就地换卡、job 帧攒一拍对账。 */

const WORKFLOW: Workflow = {
  id: 'translate-review',
  title: '翻译 → 确认 → 审校',
  start: 'translate',
  nodes: {
    review: { kind: 'call', prompt: 'r', next: null },
    translate: { kind: 'call', prompt: 't', next: 'confirm' },
    confirm: { kind: 'wait', on: { kind: 'confirm' }, next: 'review' },
  },
}

let seq = 0
const rec = (type: SealedJobRecord['type'], data: unknown): SealedJobRecord => ({ type, data, seq: ++seq, time: 1000 + seq } as SealedJobRecord)

function waitingRecords(): SealedJobRecord[] {
  seq = 0
  return [
    rec('ledger/opened', { ledger: 'job', version: 1, id: 'j1' }),
    rec('job/created', { workflowId: 'translate-review', title: '翻译审校(English):你好', sessionId: null, input: { text: '你好', target: 'English' }, by: 'ext:translate-review', workflow: WORKFLOW }),
    rec('job/node-started', { nodeId: 'translate', kind: 'call', runId: null }),
    rec('job/node-ended', { nodeId: 'translate', outcome: 'completed', output: 'Hello' }),
    rec('job/node-started', { nodeId: 'confirm', kind: 'wait', runId: null }),
    rec('job/waiting', { nodeId: 'confirm', on: { kind: 'confirm' } }),
  ]
}

const jobCard = (id: string, status: JobCard['status']): JobCard => ({ id, spaceId: 'default', title: id, status, currentNodeId: null, updatedAt: 1 })

function fakeJobs() {
  const calls: Array<[string, unknown]> = []
  const records = waitingRecords()
  const job = {
    queries: {
      list: async (input: unknown) => (calls.push(['list', input]), { items: [jobCard('j1', 'waiting'), jobCard('j2', 'completed')], nextCursor: null }),
      get: async (input: { jobId: string }) => (calls.push(['get', input]), { job: foldJob(input.jobId, input.jobId === 'j1' ? records : []), records: input.jobId === 'j1' ? records : [] }),
    },
    commands: {
      confirm: async (input: unknown) => (calls.push(['confirm', input]), { job: jobCard('j1', 'running') }),
      pause: async (input: unknown) => (calls.push(['pause', input]), { job: jobCard('j1', 'paused') }),
      resume: async (input: unknown) => (calls.push(['resume', input]), { job: jobCard('j1', 'running') }),
      cancel: async (input: unknown) => (calls.push(['cancel', input]), { job: jobCard('j1', 'cancelled') }),
    },
  } as unknown as ContractClient<JobContract>
  return { job, calls }
}

function jobFeed() {
  const jobs = new Set<NextJobListener>()
  const readies = new Set<NextReadyListener>()
  return {
    feed: {
      onJob: (listener: NextJobListener) => (jobs.add(listener), () => void jobs.delete(listener)),
      onReady: (listener: NextReadyListener) => (readies.add(listener), () => void readies.delete(listener)),
    },
    push: (jobId: string, record: unknown) => {
      for (const listener of jobs) listener(jobId, record)
    },
    size: () => jobs.size + readies.size,
  }
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

describe('任务(新后端)', () => {
  it('几步按图的先后排(从 start 顺着 next,走不到的接在后面);产出写成文字', () => {
    expect(orderedNodes(WORKFLOW).map(([id]) => id)).toEqual(['translate', 'confirm', 'review'])
    expect(outputText('Hello')).toBe('Hello')
    expect(outputText([{ branchId: 'b', providerId: 'p', modelId: 'm1', text: 'a' }, { branchId: 'c', providerId: 'p', modelId: 'm2', text: 'b' }])).toBe('m1:a\n\nm2:b')
    expect(outputText(null)).toBeNull()
  })

  it('详情:状态、在等你确认、走到第几步、每步的状态与产出、过程', () => {
    const records = waitingRecords()
    const detail = detailOf(foldJob('j1', records), records)
    expect(detail.card).toMatchObject({ status: 'waiting', waitingFor: 'confirm', title: '翻译审校(English):你好' })
    expect(detail.kind).toBe('translate-review')
    expect(detail.currentStep).toBe(2)
    expect(detail.steps.map((step) => [step.kind, step.state, step.output])).toEqual([
      ['model', 'done', 'Hello'],
      ['confirm', 'waiting', null],
      ['model', 'pending', null],
    ])
    expect(detail.events.map((event) => [event.kind, event.step])).toEqual([
      ['created', null],
      ['stepStarted', 1],
      ['stepDone', 1],
      ['stepStarted', 2],
      ['waiting', 2],
    ])
    expect(detail.events.at(-1)!.waitingFor).toBe('confirm')
  })

  it('列表里在等的那几张问出在等什么;在等你确认的单独一格只留等确认的', async () => {
    const fake = fakeJobs()
    const feed = jobFeed()
    const backend = new NextTasksBackend({ job: async () => fake.job, stream: () => feed.feed })
    const list = backend.list('default')
    await list.ensure()
    expect(list.get().data!.map((card) => [card.id, card.status, card.waitingFor])).toEqual([['j1', 'waiting', 'confirm'], ['j2', 'completed', null]])
    expect(fake.calls.filter(([name]) => name === 'get')).toEqual([['get', { jobId: 'j1', limit: 1 }]])
    const waiting = backend.waitingForYou()
    await waiting.ensure()
    expect(fake.calls).toContainEqual(['list', { status: 'waiting', limit: 100 }])
    expect(waiting.get().data!.map((card) => card.id)).toEqual(['j1'])
    backend.close()
  })

  it('确认:带备注调 confirm,答回来的卡就地换进列表、从「在等你确认」里摘掉;job 帧攒一拍对账', async () => {
    const fake = fakeJobs()
    const feed = jobFeed()
    const backend = new NextTasksBackend({ job: async () => fake.job, stream: () => feed.feed })
    const list = backend.list('default')
    const waiting = backend.waitingForYou()
    const offs = [list.subscribe(() => undefined), waiting.subscribe(() => undefined)]
    await Promise.all([list.ensure(), waiting.ensure()])
    const confirmed = backend.confirm.run({ jobId: 'j1', note: '口语一点' })
    await confirmed
    expect(fake.calls).toContainEqual(['confirm', { jobId: 'j1', note: '口语一点' }])
    await sleep(0)
    const before = fake.calls.length
    feed.push('j1', { type: 'job/woke' })
    feed.push('j1', { type: 'job/node-ended' })
    await sleep(80)
    const lists = fake.calls.slice(before).filter(([name, input]) => name === 'list' && (input as { spaceId?: string }).spaceId === 'default')
    expect(lists).toHaveLength(1)
    for (const off of offs) off()
    backend.close()
    expect(feed.size()).toBe(0)
  })
})
