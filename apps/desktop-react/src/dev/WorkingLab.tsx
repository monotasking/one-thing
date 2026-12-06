import { useEffect, useState } from 'react'
import { presentToolCard } from '../content/assemble/present'
import type { ProjectedToolCall, SegmentModel } from '../content/model/segments'
import { TurnReply } from '../content/message/TurnReply'
import { useT } from '../i18n'
import { Button } from '../ui/Button'
import row from '../content/ChatStream.module.css'
import s from './WorkingLab.module.css'

const T0 = 1_700_000_000_000

type LabCall = ProjectedToolCall

function prose(text: string): SegmentModel {
  return {
    kind: 'rich-text',
    blocks: [{ kind: 'paragraph', inline: [{ type: 'text', text }] }],
    offsets: [0],
  }
}

function call(id: string, toolName: string, patch: Partial<LabCall> = {}): LabCall {
  return {
    id,
    toolId: toolName,
    toolName,
    arguments: {},
    status: 'completed',
    timestamp: T0,
    ...patch,
  } as LabCall
}

function ran(id: string, toolName: string, args: Record<string, unknown>, at: number, ms: number, patch: Partial<LabCall> = {}): LabCall {
  return call(id, toolName, {
    arguments: args,
    startTime: T0 + at,
    endTime: T0 + at + ms,
    durationMs: ms,
    ...patch,
  })
}

function out(text: string, exitCode = 0): Partial<LabCall> {
  return { result: { content: [{ type: 'text', text }], details: { exitCode } } }
}

function text(body: string): Partial<LabCall> {
  return { result: { content: [{ type: 'text', text: body }], details: { lineCount: body.split('\n').length } } }
}

const CLIENT_TS = `import { withToken } from './token'

export async function authFetch(input: RequestInfo, init?: RequestInit) {
  const res = await fetch(input, withToken(init))
  if (res.status === 401) return undefined
  return res.json()
}`

const LOGIN_TSX = `import { authFetch } from '../api/client'

export function Login() {
  const user = useUser()
  if (!user) return null
  return <LoginForm onSubmit={submit} />
}`

const CLIENT_DIFF = `--- a/src/api/client.ts
+++ b/src/api/client.ts
@@ -3,6 +3,9 @@ import { withToken } from './token'
 export async function authFetch(input: RequestInfo, init?: RequestInit) {
   const res = await fetch(input, withToken(init))
-  if (res.status === 401) return undefined
+  if (res.status === 401) {
+    throw new AuthError('账号或密码错误')
+  }
   return res.json()
 }`

const LOGIN_TEST = `import { render, screen } from '@testing-library/react'
import { Login } from './Login'

it('401 时提示账号或密码错误', async () => {
  mockFetch(401)
  render(<Login />)
  expect(await screen.findByText('账号或密码错误')).toBeTruthy()
})`

const CLIENT_CHANGES: Partial<LabCall> = { changes: { additions: 3, deletions: 1, diff: CLIENT_DIFF } } as Partial<LabCall>

function group(calls: readonly LabCall[], running: boolean, thinking = false): SegmentModel {
  return { kind: 'tool-group', card: { ...presentToolCard([...calls]), running, thinking } }
}

const DONE_SEGMENTS: SegmentModel[] = [
  prose('先看一下登录页的鉴权分支和最近的改动。'),
  group([
    ran('a1', 'bash', { command: 'git status --short' }, 0, 180, out(' M src/api/client.ts\n?? src/pages/Login.test.tsx')),
    ran('a2', 'bash', { command: 'git log --oneline -5 -- src/pages/Login.tsx' }, 300, 210, out('a41c9e2 登录页改用 authFetch\n7f03b11 表单校验提示文案\n2d8e5aa 升级 react-router 到 7')),
    ran('a3', 'bash', { command: 'rg -n "401" src/pages src/api' }, 600, 320, out('src/api/client.ts:41:    if (res.status === 401) return undefined\nsrc/pages/Login.tsx:58:  if (!user) return null')),
    ran('a4', 'bash', { command: 'rg -n "authFetch" src' }, 1_000, 280, out("src/api/client.ts:12:export async function authFetch(\nsrc/pages/Login.tsx:9:import { authFetch } from '../api/client'\nsrc/pages/Profile.tsx:7:import { authFetch } from '../api/client'")),
    ran('a5', 'bash', { command: 'sed -n 1,80p src/api/client.ts' }, 1_400, 90, out('export async function authFetch(input: RequestInfo, init?: RequestInit) {\n  const res = await fetch(input, withToken(init))\n  if (res.status === 401) return undefined\n  return res.json()\n}')),
    ran('a6', 'bash', { command: 'npm run typecheck' }, 1_600, 6_400, out('> tsc -p tsconfig.json --noEmit\n\nFound 0 errors.')),
    ran('a7', 'bash', { command: 'git diff --stat' }, 8_200, 150, out(' src/api/client.ts | 15 ++++++++++++---\n 1 file changed, 12 insertions(+), 3 deletions(-)')),
  ], false),
  prose('问题在 token 过期时，401 被当成网络错误吞掉了，页面拿到 undefined 就白屏。我把这个分支补上，再跑一遍相关测试。'),
  group([
    ran('b1', 'read', { path: 'src/api/client.ts' }, 9_000, 120, text(CLIENT_TS)),
    ran('b2', 'read', { path: 'src/pages/Login.tsx' }, 9_200, 110, text(LOGIN_TSX)),
    ran('b3', 'edit', { path: 'src/api/client.ts' }, 9_500, 900, CLIENT_CHANGES),
    ran('b3w', 'write', { path: 'src/pages/Login.test.tsx', content: LOGIN_TEST }, 10_400, 150, text('Successfully wrote 236 bytes to src/pages/Login.test.tsx')),
    ran('b4', 'bash', { command: 'npm test -- Login' }, 10_600, 3_800, out(' ✓ 401 时提示账号或密码错误 (38 ms)\nTests: 1 failed, 5 passed, 6 total')),
    ran('b5', 'bash', { command: 'npm test -- client' }, 14_600, 2_900, out('Tests: 12 passed, 12 total')),
  ], false),
  prose('有一条用例没过，是快照还停在旧文案上。更新快照后整组重跑，再过一遍 lint。'),
  group([
    ran('c1', 'bash', { command: 'npm test -- Login -u' }, 18_000, 3_600, out('› 1 snapshot updated.\nTests: 6 passed, 6 total')),
    ran('c2', 'bash', { command: 'npm test' }, 21_800, 12_400, out('Test Suites: 24 passed, 24 total\nTests:       188 passed, 188 total')),
    ran('c3', 'bash', { command: 'npm run lint' }, 34_400, 4_100, {
      ...out("src/api/client.ts\n  41:9  error  'res' is assigned a value but never used\n✖ 1 problem (1 error, 0 warnings)", 1),
      status: 'failed',
      error: 'src/api/client.ts:41 no-unused-vars',
    }),
    ran('c4', 'bash', { command: 'npm run lint -- --fix' }, 38_700, 4_300, out('✔ No problems found')),
  ], false),
]

function live(id: string, toolName: string, args: Record<string, unknown>, patch: Partial<LabCall> = {}): LabCall {
  return call(id, toolName, { arguments: args, status: 'executing', ...patch })
}

function finish(one: LabCall): LabCall {
  const { progress: _progress, ...rest } = one
  const durationMs = Math.max(0, Date.now() - (one.startTime ?? Date.now()))
  return { ...rest, status: 'completed', durationMs, endTime: (one.startTime ?? 0) + durationMs, ...(DONE_OUT[one.id] ?? {}) }
}

const L_READ = live('l-read', 'read', { path: 'src/pages/Login.tsx' })
const L_RG = live('l-rg', 'bash', { command: 'rg -n "401" src/pages src/api' })
const L_GIT = live('l-git', 'bash', { command: 'git log --oneline -3 -- src/api/client.ts' })
const L_SED = live('l-sed', 'bash', { command: 'sed -n 1,80p src/api/client.ts' })
const L_EDIT = live('l-edit', 'edit', { path: 'src/api/client.ts' })
const L_TEST = live('l-test', 'bash', { command: 'npm test -- Login' }, {
  progress: { outputTail: ' RUNS  src/pages/Login.test.tsx' },
})
const L_LINT = live('l-lint', 'bash', { command: 'npm run lint' })
const LONG_COMMAND =
  'npx vitest run src/pages/Login.test.tsx src/api/client.test.ts --reporter=verbose --coverage --coverage.include=src/api --coverage.include=src/pages'
const L_LONG = call('l-long', 'bash', { status: 'input-streaming', streamingArgs: '' } as Partial<LabCall>)
const LONG_ARGS = JSON.stringify({ command: LONG_COMMAND })
const LONG_CHUNK = 4
const LONG_EVERY = 32

const TEST_TAIL_1 = ' RUNS  src/pages/Login.test.tsx\n ✓ 渲染登录表单 (21 ms)'
const TEST_TAIL_2 = ' ✓ 渲染登录表单 (21 ms)\n ✓ 401 时提示账号或密码错误 (38 ms)'

const DONE_OUT: Record<string, Partial<LabCall>> = {
  'l-read': text(LOGIN_TSX),
  'l-edit': CLIENT_CHANGES,
  'l-rg': out('src/api/client.ts:41:    if (res.status === 401) return undefined'),
  'l-git': out('a41c9e2 登录页改用 authFetch\n7f03b11 表单校验提示文案\n2d8e5aa 升级 react-router 到 7'),
  'l-sed': out('  if (res.status === 401) return undefined\n  return res.json()'),
  'l-test': out(' ✓ 401 时提示账号或密码错误 (38 ms)\nTests: 6 passed, 6 total'),
  'l-lint': out('✔ No problems found'),
  'l-long': out(' ✓ src/pages/Login.test.tsx (6 tests)\n ✓ src/api/client.test.ts (12 tests)\nCoverage: 91.4%'),
}

const NOTE_1 = prose('我先检查登录页的鉴权分支，再跑一遍相关测试。')
const NOTE_2 = prose('401 被当成网络错误吞掉了。补上这个分支，然后跑测试。')
const ANSWER = prose('已修复：登录接口返回 401 时，表单会提示「账号或密码错误」，不再白屏。')

const THINKING: SegmentModel = { kind: 'thinking', blocks: [], tail: '', live: true, thinking: true, preview: '', latest: '' }

type Part = { kind: 'text'; segment: SegmentModel } | { kind: 'tools'; calls: LabCall[] }
type Phase = 'waiting' | 'thinking' | 'busy'

interface ReplayState {
  parts: Part[]
  phase: Phase
  running: boolean
}

const EMPTY_REPLAY: ReplayState = { parts: [], phase: 'waiting', running: true }

const addText = (segment: SegmentModel) => (state: ReplayState): ReplayState => ({
  ...state,
  phase: 'busy',
  parts: [...state.parts, { kind: 'text', segment }],
})

const addTool = (one: LabCall) => (state: ReplayState): ReplayState => {
  const started = { ...one, startTime: Date.now() }
  const last = state.parts[state.parts.length - 1]
  const parts =
    last?.kind === 'tools'
      ? [...state.parts.slice(0, -1), { kind: 'tools' as const, calls: [...last.calls, started] }]
      : [...state.parts, { kind: 'tools' as const, calls: [started] }]
  return { ...state, phase: 'busy', parts }
}

const mapCall = (id: string, fn: (one: LabCall) => LabCall) => (state: ReplayState): ReplayState => ({
  ...state,
  parts: state.parts.map((part) =>
    part.kind === 'tools' ? { ...part, calls: part.calls.map((one) => (one.id === id ? fn(one) : one)) } : part,
  ),
})

const done = (one: LabCall) => mapCall(one.id, finish)
const tail = (one: LabCall, outputTail: string) => mapCall(one.id, (item) => ({ ...item, progress: { outputTail } }))
const phase = (next: Phase) => (state: ReplayState): ReplayState => ({ ...state, phase: next })
const stop = (state: ReplayState): ReplayState => ({ ...state, running: false, phase: 'busy' })
const chain = (...steps: ((state: ReplayState) => ReplayState)[]) => (state: ReplayState) =>
  steps.reduce((acc, step) => step(acc), state)
const feedArgs = (one: LabCall, upTo: number) =>
  mapCall(one.id, (item) => ({ ...item, streamingArgs: LONG_ARGS.slice(0, upTo), liveAt: Date.now() }) as LabCall)
const closeArgs = (one: LabCall) =>
  mapCall(one.id, (item) => {
    const { streamingArgs: _args, liveAt: _liveAt, ...rest } = item as LabCall & { streamingArgs?: string; liveAt?: number }
    return { ...rest, arguments: { command: LONG_COMMAND }, status: 'executing' } as LabCall
  })

const LONG_START = 11_400
const LONG_FEED: readonly (readonly [number, (state: ReplayState) => ReplayState])[] = Array.from(
  { length: Math.ceil(LONG_ARGS.length / LONG_CHUNK) },
  (_, index) => [LONG_START + 50 + index * LONG_EVERY, feedArgs(L_LONG, (index + 1) * LONG_CHUNK)] as const,
)
const LONG_ARGS_DONE = LONG_START + 50 + LONG_FEED.length * LONG_EVERY

const SCRIPT: readonly (readonly [number, (state: ReplayState) => ReplayState])[] = [
  [700, phase('thinking')],
  [1_700, addText(NOTE_1)],
  [2_300, addTool(L_READ)],
  [3_000, chain(done(L_READ), addTool(L_RG))],
  [3_700, chain(done(L_RG), phase('thinking'))],
  [4_600, addTool(L_GIT)],
  [5_200, chain(done(L_GIT), addTool(L_SED))],
  [5_900, chain(done(L_SED), phase('waiting'))],
  [6_500, addText(NOTE_2)],
  [7_000, phase('thinking')],
  [7_700, addTool(L_EDIT)],
  [8_500, chain(done(L_EDIT), addTool(L_TEST))],
  [9_000, tail(L_TEST, TEST_TAIL_1)],
  [9_500, tail(L_TEST, TEST_TAIL_2)],
  [10_000, chain(done(L_TEST), phase('thinking'))],
  [10_700, addTool(L_LINT)],
  [LONG_START, chain(done(L_LINT), addTool(L_LONG))],
  ...LONG_FEED,
  [LONG_ARGS_DONE, closeArgs(L_LONG)],
  [LONG_ARGS_DONE + 1_500, chain(done(L_LONG), phase('waiting'))],
  [LONG_ARGS_DONE + 2_100, addText(ANSWER)],
  [LONG_ARGS_DONE + 3_100, stop],
]

function segmentsOf(state: ReplayState): SegmentModel[] {
  const thinking = state.running && state.phase === 'thinking'
  const segments = state.parts.map((part) =>
    part.kind === 'text' ? part.segment : group(part.calls, state.running, thinking),
  )
  const last = state.parts[state.parts.length - 1]
  return thinking && last?.kind !== 'tools' ? [...segments, THINKING] : segments
}

function useReplay(play: number) {
  const [state, setState] = useState<ReplayState>(EMPTY_REPLAY)

  useEffect(() => {
    setState(EMPTY_REPLAY)
    const timers = SCRIPT.map(([ms, step]) => setTimeout(() => setState(step), ms))
    return () => {
      for (const timer of timers) clearTimeout(timer)
    }
  }, [play])

  return { segments: segmentsOf(state), running: state.running }
}

export function WorkingLab() {
  const t = useT()
  const [play, setPlay] = useState(0)
  const replay = useReplay(play)

  return (
    <main className={s.page}>
      <header className={s.top}>
        <div>
          <div className={s.eyebrow}>dev lab</div>
          <h1 className={s.title}>过程区 · 工具组</h1>
          <p className={s.lede}>
            组没跑完时头行依次滚过思考中、正在做什么、等待响应；跑完滚成「运行了几条命令」并写耗时。点头行展开逐条，点一条命令看它的输出。
          </p>
        </div>
        <Button size="sm" onClick={() => setPlay((n) => n + 1)}>
          {t('chat.retry')}
        </Button>
      </header>

      <section className={s.section}>
        <h2 className={s.sectionTitle}>进行中</h2>
        <div className={s.chat} data-lab="live">
          <div className={s.user}>登录页偶尔白屏，帮我修一下</div>
          <div className={row.row}>
            <TurnReply
              key={play}
              messageId="working-lab-live"
              segments={replay.segments}
              streaming={replay.running}
              ctx={{ messageId: 'working-lab-live', streaming: replay.running }}
            />
          </div>
        </div>
      </section>

      <section className={s.section}>
        <h2 className={s.sectionTitle}>完成态</h2>
        <div className={s.chat} data-lab="done">
          <div className={s.user}>登录页偶尔白屏，帮我修一下</div>
          <div className={row.row}>
            <TurnReply
              messageId="working-lab-done"
              segments={DONE_SEGMENTS}
              streaming={false}
              ctx={{ messageId: 'working-lab-done', streaming: false }}
            />
          </div>
        </div>
      </section>
    </main>
  )
}
