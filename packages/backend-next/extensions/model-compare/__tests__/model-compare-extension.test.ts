import { afterEach, describe, expect, it } from 'vitest'
import { Client, Transport, type ContractClient } from '@onething/client-next/client-next'
import { jobContract } from '@onething/contract/job'
import { MODEL_COMPARE_RECORD, modelCompareContract } from '@onething/contract/model-compare'
import { sessionContract } from '@onething/contract/session'
import { ROOT_BRANCH_ID } from '@onething/contract/session-records'
import { defineExtension, type ExtensionDefinition } from '@onething/backend-next/extension'
import { buildWorld, type World } from '../../../session/__tests__/session-world.js'
import { modelCompareExtension } from '../model-compare-extension.js'

let world: World | null = null
afterEach(async () => {
  await world?.dispose()
  world = null
})

interface Clients {
  readonly w: World
  readonly compare: ContractClient<typeof modelCompareContract>
  readonly jobs: ContractClient<typeof jobContract>
  readonly sessions: ContractClient<typeof sessionContract>
}

async function open(extensions: ExtensionDefinition[] = []): Promise<Clients> {
  const w = world = await buildWorld({ extensions: [modelCompareExtension, ...extensions], http: true })
  const client = new Client(new Transport({ baseUrl: w.address!.baseUrl, token: w.address!.token }))
  return { w, compare: client.of(modelCompareContract), jobs: client.of(jobContract), sessions: client.of(sessionContract) }
}

async function waitFor(condition: () => Promise<boolean>, attempts = 400): Promise<void> {
  for (let i = 0; i < attempts; i++) {
    if (await condition()) return
    await new Promise((resolve) => setTimeout(resolve, 5))
  }
  throw new Error('等不到条件成立')
}

async function chattedSession(w: World): Promise<string> {
  const session = await w.sessions.create({ title: '对比' })
  await session.send({ text: '先聊一句' })
  await session.idle()
  return session.id
}

const TWO_MODELS = [{ providerId: 'fake', modelId: 'fake-1' }, { providerId: 'fake', modelId: 'fake-counted' }]

describe('分叉对比模型扩展', () => {
  it('两个假模型:每个模型一条分支各答一轮,answers 按模型顺序两条,verdict 是缺省模型那次辅助请求的输出(prompt 里有原话与两家回答);会话多两条分支、标题是「服务商/模型」,根分支一条没多;prompt 里的 {{…}} 原样发出', async () => {
    const { w, compare, jobs, sessions } = await open()
    const sessionId = await chattedSession(w)
    const rootBefore = (await sessions.queries.get({ sessionId })).messages.map((m) => m.id)
    const prompt = '哪种写法好:{{input.x}}'
    const { jobId } = await compare.commands.start({ sessionId, prompt, models: TWO_MODELS })
    await waitFor(async () => (await compare.queries.get({ jobId })).status === 'completed')

    const answers = TWO_MODELS.map((model) => ({ ...model, text: `echo(2): ${prompt}` }))
    const judge = w.fake.requests.find((request) => request.messages[0]?.id === `${jobId}/judge`)
    const judgePrompt = judge?.messages[0].content.map((part) => (part.kind === 'text' ? part.text : '')).join('') ?? ''
    expect(await compare.queries.get({ jobId })).toEqual({ status: 'completed', answers, verdict: `echo(1): ${judgePrompt}` })
    expect(judge).toMatchObject({ modelId: 'fake-1', tools: [] })
    expect(judge?.system).toContain('compare answers')
    expect(judgePrompt).toContain(prompt)
    for (const model of TWO_MODELS) expect(judgePrompt).toContain(`"modelId":"${model.modelId}"`)
    const branchRequests = w.fake.requests.filter((request) => request !== judge).slice(1)
    expect(branchRequests.map((request) => request.modelId).sort()).toEqual(['fake-1', 'fake-counted'])

    const folded = await sessions.queries.get({ sessionId })
    const branches = Object.values(folded.branches).filter((branch) => branch.id !== ROOT_BRANCH_ID)
    expect(branches.map((branch) => [branch.parentBranchId, branch.fromMessageId, branch.title])).toEqual([
      [ROOT_BRANCH_ID, rootBefore.at(-1), 'fake/fake-1'],
      [ROOT_BRANCH_ID, rootBefore.at(-1), 'fake/fake-counted'],
    ])
    expect(folded.messages.filter((m) => m.branchId === ROOT_BRANCH_ID).map((m) => m.id)).toEqual(rootBefore)
    expect(folded.messages.filter((m) => m.role === 'user' && m.branchId !== ROOT_BRANCH_ID).map((m) => m.role === 'user' ? m.content : null)).toEqual([prompt, prompt])
    expect((await jobs.queries.get({ jobId })).job).toMatchObject({ workflowId: 'model-compare', by: 'ext:model-compare', input: { prompt } })
    expect((await jobs.queries.list({})).items).toEqual([expect.objectContaining({ id: jobId, title: `对比 fake-1 / fake-counted:${prompt}` })])
  })

  it('还没答完时 answers 为空表、verdict 为 null;错误码:模型少于两个 INVALID_INPUT、没登记的模型 MODEL_NOT_FOUND、没有的会话 SESSION_NOT_FOUND、根分支没消息 SESSION_EMPTY,都不起 Job;没有的 Job 答 JOB_NOT_FOUND、别人起的 Job 答 NOT_MODEL_COMPARE_JOB', async () => {
    const { w, compare, jobs } = await open()
    const sessionId = await chattedSession(w)
    const empty = await w.sessions.create()
    await expect(compare.commands.start({ sessionId, prompt: 'x', models: TWO_MODELS.slice(0, 1) })).rejects.toMatchObject({ code: 'INVALID_INPUT' })
    await expect(compare.commands.start({ sessionId, prompt: 'x', models: [TWO_MODELS[0], { providerId: 'fake', modelId: 'ghost' }] })).rejects.toMatchObject({ code: 'MODEL_NOT_FOUND', details: { models: [{ providerId: 'fake', modelId: 'ghost' }] } })
    await expect(compare.commands.start({ sessionId: 'ghost', prompt: 'x', models: TWO_MODELS })).rejects.toMatchObject({ code: 'SESSION_NOT_FOUND' })
    await expect(compare.commands.start({ sessionId: empty.id, prompt: 'x', models: TWO_MODELS })).rejects.toMatchObject({ code: 'SESSION_EMPTY' })
    expect((await jobs.queries.list({})).items).toEqual([])

    const { jobId } = await compare.commands.start({ sessionId, prompt: '!hang', models: TWO_MODELS })
    await waitFor(async () => (await w.sessions.status(sessionId)).runningBranches.length === 2)
    expect(await compare.queries.get({ jobId })).toEqual({ status: 'running', answers: [], verdict: null })
    await jobs.commands.cancel({ jobId })
    expect(await compare.queries.get({ jobId })).toEqual({ status: 'cancelled', answers: [], verdict: null })

    await expect(compare.queries.get({ jobId: 'ghost' })).rejects.toMatchObject({ code: 'JOB_NOT_FOUND' })
    const { job } = await jobs.commands.start({ workflow: { id: 'model-compare', start: 'w', nodes: { w: { kind: 'wait', on: { kind: 'confirm' }, next: null } } } })
    await expect(compare.queries.get({ jobId: job.id })).rejects.toMatchObject({ code: 'NOT_MODEL_COMPARE_JOB' })
  })

  it('给分叉点:fromMessageId 是一条消息就从它那里开(换几个模型答它后面那一句),null 从会话开头开;不在这个会话里的答 MESSAGE_NOT_FOUND、不起 Job;空会话从开头开不答 SESSION_EMPTY', async () => {
    const { w, compare, jobs, sessions } = await open()
    const sessionId = await chattedSession(w)
    const [question, answer] = (await sessions.queries.get({ sessionId })).messages.map((m) => m.id)
    await expect(compare.commands.start({ sessionId, prompt: 'x', models: TWO_MODELS, fromMessageId: 'ghost' })).rejects.toMatchObject({ code: 'MESSAGE_NOT_FOUND' })
    expect((await jobs.queries.list({})).items).toEqual([])

    const fromAnswer = await compare.commands.start({ sessionId, prompt: '再问一句', models: TWO_MODELS, fromMessageId: answer })
    await waitFor(async () => (await compare.queries.get({ jobId: fromAnswer.jobId })).status === 'completed')
    const fromStart = await compare.commands.start({ sessionId, prompt: '先聊一句', models: TWO_MODELS, fromMessageId: null })
    await waitFor(async () => (await compare.queries.get({ jobId: fromStart.jobId })).status === 'completed')
    expect((await compare.queries.get({ jobId: fromAnswer.jobId })).answers.map((one) => one.text)).toEqual(['echo(2): 再问一句', 'echo(2): 再问一句'])
    expect((await compare.queries.get({ jobId: fromStart.jobId })).answers.map((one) => one.text)).toEqual(['echo(1): 先聊一句', 'echo(1): 先聊一句'])
    const branches = Object.values((await sessions.queries.get({ sessionId })).branches).filter((branch) => branch.id !== ROOT_BRANCH_ID)
    expect(branches.map((branch) => branch.fromMessageId)).toEqual([answer, answer, null, null])
    expect(question).not.toBe(answer)

    const empty = await w.sessions.create()
    const { jobId } = await compare.commands.start({ sessionId: empty.id, prompt: '你好', models: TWO_MODELS, fromMessageId: null })
    await waitFor(async () => (await compare.queries.get({ jobId })).status === 'completed')
  })

  it('会话账本里记三条:started(分叉点、模型)、forked(分支 id 与模型同序)、ended(结局与对比那一段);没给分叉点时 started 记的是根分支最后一条;取消的 Job 记 cancelled、verdict 为 null', async () => {
    const { w, compare, jobs, sessions } = await open()
    const sessionId = await chattedSession(w)
    const latest = (await sessions.queries.get({ sessionId })).messages.at(-1)?.id
    const { jobId } = await compare.commands.start({ sessionId, prompt: '比一比', models: TWO_MODELS })
    await waitFor(async () => (await w.sessions.readLedger(sessionId)).some((r) => r.type === MODEL_COMPARE_RECORD.ended))
    const records = (await w.sessions.readLedger(sessionId)).filter((r) => r.type.startsWith('ext/model-compare/'))
    const fanout = (await jobs.queries.get({ jobId })).job
    const branchIds = Object.values((await sessions.queries.get({ sessionId })).branches).filter((branch) => branch.id !== ROOT_BRANCH_ID).map((branch) => branch.id)
    expect(records.map((r) => [r.type, r.data])).toEqual([
      [MODEL_COMPARE_RECORD.started, { jobId, fromMessageId: latest, models: TWO_MODELS }],
      [MODEL_COMPARE_RECORD.forked, { jobId, branchIds }],
      [MODEL_COMPARE_RECORD.ended, { jobId, status: 'completed', verdict: (await compare.queries.get({ jobId })).verdict }],
    ])
    expect(fanout.status).toBe('completed')

    const hung = await compare.commands.start({ sessionId, prompt: '!hang', models: TWO_MODELS, fromMessageId: latest })
    await waitFor(async () => (await w.sessions.status(sessionId)).runningBranches.length === 2)
    await jobs.commands.cancel({ jobId: hung.jobId })
    await waitFor(async () => (await w.sessions.readLedger(sessionId)).some((r) => r.type === MODEL_COMPARE_RECORD.ended && (r.data as { jobId: string }).jobId === hung.jobId))
    expect((await w.sessions.readLedger(sessionId)).filter((r) => r.type === MODEL_COMPARE_RECORD.ended).at(-1)?.data).toEqual({ jobId: hung.jobId, status: 'cancelled', verdict: null })
  })

  it('Job 落在会话所在的空间:work 里的会话起的对比 Job 带 spaceId work,两条分支与裁判那次辅助请求都按 work 发', async () => {
    const seen: Array<[string, string]> = []
    const watch = defineExtension({
      manifest: { id: 'request-spaces', name: '请求的空间', version: '0', description: '测试用:记下每次请求的用途与空间' },
      activate(api) { api.stages.observe('request.after', (request, ctx) => { seen.push([request.purpose, ctx.spaceId]) }) },
    })
    const { w, compare, jobs } = await open([watch])
    await w.spaces.create({ id: 'work', name: '工作' })
    const session = await w.sessions.create({ title: '对比', spaceId: 'work' })
    await session.send({ text: '先聊一句' })
    await session.idle()
    const { jobId } = await compare.commands.start({ sessionId: session.id, prompt: '比一比', models: TWO_MODELS })
    await waitFor(async () => (await compare.queries.get({ jobId })).status === 'completed')
    expect((await jobs.queries.get({ jobId })).job.spaceId).toBe('work')
    expect(seen.find(([purpose]) => purpose === `job:${jobId}/judge`)).toEqual([`job:${jobId}/judge`, 'work'])
    expect(new Set(seen.map(([, spaceId]) => spaceId))).toEqual(new Set(['work']))
  })
})
