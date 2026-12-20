import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { CSSProperties, ReactNode } from 'react'
import { presentToolCard } from '../content/assemble/present'
import { ToolStepRow } from '../content/tools/ToolCard'
import toolCss from '../content/tools/ToolCard.module.css'
import { markdownToFrame } from '../content/assemble/markdown'
import type { ProjectedToolCall, SegmentModel, ToolCardModel } from '../content/model/segments'
import { TurnReply } from '../content/message/TurnReply'
import chat from '../content/ChatStream.module.css'
import { READING_PRESETS, readingVars, type ReadingPresetId } from '../reading/types'
import { Button } from '../ui/Button'
import { Segmented } from '../ui/Segmented'
import s from './ChatLayoutLab.module.css'

type Layout = 'today' | 'draft' | 'trim' | 'rhythm'
type LineMode = 'tip' | 'dim' | 'joined' | 'pill' | 'body'
type TypeMode = 'today' | 'draft'
type ProcMode = 'now' | 'fade' | 'blur' | 'wipe' | 'push'

const T0 = 1_700_000_000_000
const ROOT = '/Users/me/shop'

interface StepSpec {
  thought?: string
  call: ProjectedToolCall
}

function call(id: string, toolName: string, args: Record<string, unknown>, at: number, ms: number, output: string): ProjectedToolCall {
  return {
    id,
    toolId: toolName,
    toolName,
    arguments: args,
    status: 'completed',
    timestamp: T0,
    startTime: T0 + at,
    endTime: T0 + at + ms,
    durationMs: ms,
    result: { content: [{ type: 'text', text: output }], details: { exitCode: 0 } },
  } as ProjectedToolCall
}

const STEPS: StepSpec[] = [
  {
    thought: '先看看登录页现在的鉴权分支是怎么写的。用户说的是偶尔白屏，多半是某个异常路径没处理。先列一下最近动过的文件。',
    call: call('s1', 'bash', { command: 'git status --short' }, 0, 180, ' M src/api/client.ts\n M src/pages/Login.tsx\n?? src/pages/__tests__/Login.test.tsx'),
  },
  {
    thought: '改动集中在 client.ts。白屏通常是渲染时拿到了 undefined，所以要找返回 undefined 的地方。搜一下 401 的处理。',
    call: call('s2', 'bash', { command: 'rg -n "401" src/pages src/api' }, 300, 320, 'src/api/client.ts:41:    if (res.status === 401) return undefined\nsrc/api/client.ts:58:  // 401 交给上层处理\nsrc/pages/Login.tsx:22:  if (!data) return null'),
  },
  {
    call: call('s3', 'read', { path: `${ROOT}/src/api/client.ts` }, 700, 110, 'export async function authFetch(url: string) {\n  const res = await fetch(url, { credentials: \'include\' })\n  if (res.status === 401) return undefined\n  return res.json()\n}'),
  },
  {
    call: {
      ...call('s3e', 'edit', { path: `${ROOT}/src/api/client.ts` }, 900, 60, 'ok'),
      changes: {
        filePath: `${ROOT}/src/api/client.ts`,
        additions: 1,
        deletions: 1,
        diff: '--- a/src/api/client.ts\n+++ b/src/api/client.ts\n@@ -39,5 +39,5 @@\n export async function authFetch(url: string) {\n   const res = await fetch(url, { credentials: \'include\' })\n-  if (res.status === 401) return undefined\n+  if (res.status === 401) throw new AuthError(res)\n   return res.json()\n }\n',
      },
    } as ProjectedToolCall,
  },
  {
    thought: '找到了：401 直接返回 undefined，登录页拿到 undefined 就什么都不画。应该抛出一个明确的鉴权错误，让表单显示提示。改完跑一下登录页的测试。',
    call: call('s4', 'bash', { command: 'npm test -- Login' }, 1_000, 3_800, ' PASS  src/pages/__tests__/Login.test.tsx\n  Login\n    ✓ 正常登录 (42 ms)\n    ✓ 401 时显示过期提示 (18 ms)\n    ✓ 提示后再次提交 (25 ms)\n\nTests:       6 passed, 6 total\nTime:        3.21 s'),
  },
  {
    thought: '测试过了。顺手跑一遍类型检查，确认 AuthError 的导入没有漏。',
    call: call('s5', 'bash', { command: 'npm run typecheck' }, 5_000, 6_400, 'Found 0 errors.'),
  },
]

function sentences(text: string): string[] {
  return text
    .split(/(?<=[。！？!?])/)
    .map((one) => one.trim())
    .filter(Boolean)
}

function toolGroup(steps: readonly StepSpec[], live = false, thinking = false): SegmentModel {
  const card: ToolCardModel = presentToolCard(steps.map((step) => step.call))
  return { kind: 'tool-group', card: { ...card, running: live, thinking } }
}

function md(id: string, text: string): SegmentModel {
  const { blocks, offsets, ids } = markdownToFrame(id, text, false)
  return { kind: 'rich-text', blocks, offsets, ids }
}

const ANSWER = `问题在 [client.ts](${ROOT}/src/api/client.ts#L41)：token 过期时接口返回 401，这里直接返回了 \`undefined\`，[Login.tsx](${ROOT}/src/pages/Login.tsx#L18-L26) 拿到之后什么都不画，**于是白屏**。

这个分支是去年加重试逻辑时留下的。当时的想法是「401 交给上层处理」，但上层从来没有接过它：登录页只判断了 \`data\` 有没有值，没有值就什么都不渲染，也不报错。所以用户看到的是一整块空白，控制台里也没有任何红字，很难第一时间想到是 token 的问题。

我顺着调用链又查了一遍，一共有三个页面经过这条路径，只有登录页会白屏；另外两个页面外面包了错误边界，表现是跳回登录页。

## 改了什么

改动分三处，都很小，没有动接口的形状：

- **抛出鉴权错误**：[client.ts](${ROOT}/src/api/client.ts:41) 在 401 时抛出 \`AuthError\`，不再返回 \`undefined\`。其他状态码的处理保持不变。
- **表单给出提示**：[Login.tsx:22](${ROOT}/src/pages/Login.tsx#L22) 捕获 \`AuthError\`，在表单上方提示「登录已过期，请重新登录」，输入框里的用户名保留。
- **补上测试**：新增 [Login.test.tsx](${ROOT}/src/pages/Login.test.tsx)，覆盖 401 这条路径，以及提示出现后再次提交能正常登录。

\`\`\`ts
if (res.status === 401) {
  throw new AuthError('登录已过期')
}
\`\`\`

抛错而不是返回一个特殊值，是因为调用方已经都有 \`try / catch\`，抛错能直接走进现有的错误处理；返回特殊值的话，每个调用方都要多写一个判断，漏一个就又是白屏。

### 改动的文件

| 文件 | 改动 | 说明 |
| --- | --- | --- |
| [client.ts](${ROOT}/src/api/client.ts) | +3 −1 | 401 时抛出 \`AuthError\`，其他状态码照旧返回 |
| [Login.tsx](${ROOT}/src/pages/Login.tsx) | +9 −2 | 捕获 \`AuthError\`，在表单上方提示「登录已过期，请重新登录」，用户名保留 |
| [Login.test.tsx](${ROOT}/src/pages/Login.test.tsx) | +28 | 覆盖 401 路径与提示后再次提交 |

## 还需要你确认的

1. 提示文案用「登录已过期，请重新登录」可以吗？产品文档里没有现成的写法。
2. 过期之后要不要自动跳到登录页，而不是停在原页面提示？我这次没有改跳转逻辑。

> 注意：本地的测试账号 token 有效期是 5 分钟，复现时不用等太久；线上是 7 天。

**测试和类型检查都通过了。** 你重新登录一次就能看到新的提示。`

const FOLLOW_UP = `另外 [Profile.tsx](${ROOT}/src/pages/Profile.tsx) 也用了同一个 \`authFetch\`，我也看了一下。它的加载逻辑和登录页不一样，先看代码再下结论。`

const FOLLOW_STEPS: StepSpec[] = [
  {
    thought: '个人页也调了 authFetch，确认它在 401 时会不会同样白屏。读一下它的加载逻辑。',
    call: call('f1', 'read', { path: `${ROOT}/src/pages/Profile.tsx` }, 0, 120, 'export function Profile() {}'),
  },
]

const FOLLOW_END = `个人页外面包了错误边界，401 时会跳回登录页，不受影响。\n\n不过它的错误边界会把所有错误都当成「需要重新登录」，网络断开时也会跳回登录页，这一点和这次的问题无关，但体验不太好。要不要顺手把它改成只认 \`AuthError\`？`

const DONE_REPLY: SegmentModel[] = [toolGroup(STEPS), md('lab-answer', ANSWER)]

const FOLLOW_REPLY: SegmentModel[] = [md('lab-follow', FOLLOW_UP), toolGroup(FOLLOW_STEPS), md('lab-follow-end', FOLLOW_END)]

function failedCall(id: string, toolName: string, args: Record<string, unknown>, output: string, exitCode: number): ProjectedToolCall {
  const base = call(id, toolName, args, 0, 900, output)
  return { ...base, status: 'failed', result: { content: [{ type: 'text', text: output }], details: { exitCode } } } as ProjectedToolCall
}

const GALLERY: { label: string; call: ProjectedToolCall }[] = [
  {
    label: '命令 · 成功',
    call: call('g1', 'bash', { command: 'npm test -- Login' }, 0, 3_800, ' PASS  src/pages/__tests__/Login.test.tsx\n  Login\n    ✓ 正常登录 (42 ms)\n    ✓ 401 时显示过期提示 (18 ms)\n\nTests:       6 passed, 6 total'),
  },
  {
    label: '命令 · 很长的一行',
    call: call('g1l', 'bash', { command: 'rg -n --hidden --glob "!node_modules" --glob "!dist" "authFetch\\(|AuthError|status === 401" src/api src/pages src/components src/hooks | sort -t: -k1,1 -k2,2n | head -n 50' }, 0, 420, 'src/api/client.ts:41:  if (res.status === 401) return undefined\nsrc/pages/Login.tsx:22:  const data = await authFetch(\'/api/me\')'),
  },
  {
    label: '命令 · 多行',
    call: call('g1m', 'bash', { command: "cat > src/api/auth-error.ts <<'EOF'\nexport class AuthError extends Error {\n  constructor(readonly response: Response) {\n    super('登录已过期')\n  }\n}\nEOF\nnpx tsc --noEmit -p tsconfig.json" }, 0, 2_100, ''),
  },
  {
    label: '命令 · 失败',
    call: failedCall('g2', 'bash', { command: 'npm run typecheck' }, "src/pages/Login.tsx:22:7 - error TS2304: Cannot find name 'AuthError'.\n\nFound 1 error.", 2),
  },
  {
    label: '命令 · 运行中',
    call: { ...call('g3', 'bash', { command: 'npm run build' }, 0, 0, ''), status: 'executing', endTime: undefined, durationMs: undefined, result: undefined } as ProjectedToolCall,
  },
  {
    label: '读文件',
    call: call('g4', 'read', { path: `${ROOT}/src/api/client.ts` }, 0, 110, "export async function authFetch(url: string) {\n  const res = await fetch(url, { credentials: 'include' })\n  if (res.status === 401) return undefined\n  return res.json()\n}"),
  },
  {
    label: '改文件',
    call: {
      ...call('g5', 'edit', { path: `${ROOT}/src/api/client.ts` }, 0, 60, 'ok'),
      changes: {
        filePath: `${ROOT}/src/api/client.ts`,
        additions: 1,
        deletions: 1,
        diff: "--- a/src/api/client.ts\n+++ b/src/api/client.ts\n@@ -39,4 +39,4 @@\n export async function authFetch(url: string) {\n   const res = await fetch(url, { credentials: 'include' })\n-  if (res.status === 401) return undefined\n+  if (res.status === 401) throw new AuthError(res)\n   return res.json()\n",
      },
    } as ProjectedToolCall,
  },
  {
    label: '写新文件',
    call: call('g6', 'write', { path: `${ROOT}/src/api/auth-error.ts`, content: 'export class AuthError extends Error {\n  constructor(readonly response: Response) {\n    super(\'登录已过期\')\n  }\n}' }, 0, 40, 'ok'),
  },
  {
    label: '网页搜索',
    call: {
      ...call('g7', 'web_search', { query: 'fetch 401 credentials include' }, 0, 1_200, ''),
      result: {
        content: [{ type: 'text', text: '' }],
        details: {
          results: [
            { title: 'Using the Fetch API - MDN', url: 'https://developer.mozilla.org/en-US/docs/Web/API/Fetch_API/Using_Fetch' },
            { title: 'Response.status - MDN', url: 'https://developer.mozilla.org/en-US/docs/Web/API/Response/status' },
          ],
        },
      },
    } as ProjectedToolCall,
  },
  {
    label: '其他工具（MCP）',
    call: { ...call('g8', 'github_create_issue', { repo: 'me/shop', title: '登录页 401 白屏' }, 0, 640, ''), result: { output: '已创建 #128' } } as ProjectedToolCall,
  },
]

function GalleryTool({ spec }: { spec: { label: string; call: ProjectedToolCall } }) {
  const step = useMemo(() => presentToolCard([spec.call]).steps[0], [spec.call])
  const [open, setOpen] = useState(false)
  const ctx = useMemo(() => ({ messageId: 'lab-gallery', streaming: false, baseDir: ROOT }), [])
  return (
    <div className={s.galleryItem}>
      <span className={s.galleryLabel}>{spec.label}</span>
      <div className={`${toolCss.toolCard} ${toolCss.grouped}`} data-tool-card="true" data-open="true" data-slot="tool" data-lab-tool="">
        <div className={toolCss.list}>
          <ToolStepRow step={step} ctx={ctx} hidden={false} child={false} drawerOpen={open} onToggleDrawer={() => setOpen((v) => !v)} now={0} />
        </div>
      </div>
    </div>
  )
}

function Chrome() {
  return (
    <div className={s.chrome} data-slot="chrome">
      <span>复制</span>
      <span>重试</span>
    </div>
  )
}

function UserMsg({ children }: { children: ReactNode }) {
  return (
    <article className={`${chat.row} typeset`} data-role="user" data-lab-msg="">
      <div className={chat.user}>{children}</div>
    </article>
  )
}

function Reply({ id, segments, streaming }: { id: string; segments: readonly SegmentModel[]; streaming: boolean }) {
  return (
    <article className={`${chat.row} typeset`} data-role="assistant" data-lab-row="" data-lab-msg="">
      <TurnReply messageId={id} segments={segments} streaming={streaming} ctx={{ messageId: id, streaming, baseDir: ROOT }} />
      {!streaming && <Chrome />}
    </article>
  )
}

interface Mark {
  top: number
  height: number
  label: string
}

function measure(frame: HTMLElement): Mark[] {
  const base = frame.getBoundingClientRect().top
  const marks: Mark[] = []
  const bar = frame.querySelector<HTMLElement>('[data-lab-bar]')
  const first = frame.querySelector<HTMLElement>('[data-lab-msg] > *')
  if (bar && first) {
    const top = bar.getBoundingClientRect().bottom
    marks.push({ top: top - base, height: first.getBoundingClientRect().top - top, label: '顶' })
  }
  const pairs = (parent: Element, items: Element[]) => {
    for (let index = 1; index < items.length; index += 1) {
      const prev = items[index - 1].getBoundingClientRect()
      const next = items[index].getBoundingClientRect()
      if (prev.height === 0 || next.height === 0) continue
      marks.push({ top: prev.bottom - base, height: next.top - prev.bottom, label: '' })
    }
    void parent
  }
  const msgs = [...frame.querySelectorAll('[data-lab-msg]')]
  for (let index = 1; index < msgs.length; index += 1) {
    const prev = msgs[index - 1].lastElementChild ?? msgs[index - 1]
    const next = msgs[index].firstElementChild ?? msgs[index]
    const a = prev.getBoundingClientRect()
    const b = next.getBoundingClientRect()
    marks.push({ top: a.bottom - base, height: b.top - a.bottom, label: '轮' })
  }
  for (const row of frame.querySelectorAll('[data-lab-row]')) pairs(row, [...row.children])
  return marks.map((mark) => ({ ...mark, label: `${mark.label}${Math.round(mark.height * 10) / 10}` }))
}

function Ruler({ frameRef, deps }: { frameRef: React.RefObject<HTMLElement | null>; deps: unknown[] }) {
  const [marks, setMarks] = useState<Mark[]>([])
  const run = useCallback(() => {
    if (frameRef.current) setMarks(measure(frameRef.current))
  }, [frameRef])
  useLayoutEffect(run, [run, ...deps])
  useEffect(() => {
    const el = frameRef.current
    if (!el) return
    const observer = new ResizeObserver(() => requestAnimationFrame(run))
    observer.observe(el)
    return () => observer.disconnect()
  }, [frameRef, run])
  return (
    <div className={s.ruler} aria-hidden="true">
      {marks.map((mark, index) => (
        <span key={index} className={s.mark} style={{ '--mark-top': `${mark.top}px`, '--mark-h': `${Math.max(mark.height, 0)}px` } as CSSProperties}>
          <span className={s.markLabel}>{mark.label}</span>
        </span>
      ))}
    </div>
  )
}

function Frame({ children, ruler, deps, label }: { children: ReactNode; ruler: boolean; deps: unknown[]; label: string }) {
  const frameRef = useRef<HTMLDivElement>(null)
  return (
    <div className={s.frame} ref={frameRef} data-lab-frame={label}>
      <div className={s.bar} data-lab-bar="">
        <span className={s.barTitle}>{label}</span>
      </div>
      {children}
      {ruler && <Ruler frameRef={frameRef} deps={deps} />}
    </div>
  )
}

interface LiveState {
  done: StepSpec[]
  current?: StepSpec
  phase: 'waiting' | 'thinking' | 'calling'
  writtenSentences: number
  answer: string
  running: boolean
}

const LIVE_EMPTY: LiveState = { done: [], phase: 'waiting', writtenSentences: 0, answer: '', running: true }

function liveScript(): [number, (state: LiveState) => LiveState][] {
  const out: [number, (state: LiveState) => LiveState][] = []
  let at = 600
  for (const step of STEPS.slice(0, 4)) {
    const count = step.thought ? sentences(step.thought).length : 0
    out.push([at, (st) => ({ ...st, current: step, phase: 'thinking', writtenSentences: 0 })])
    for (let index = 1; index <= count; index += 1) {
      at += 700
      out.push([at, (st) => ({ ...st, writtenSentences: index })])
    }
    at += 500
    out.push([at, (st) => ({ ...st, phase: 'calling' })])
    at += 900
    out.push([at, (st) => ({ ...st, done: [...st.done, step], current: undefined, phase: 'waiting' })])
    at += 200
  }
  const words = sentences(ANSWER.split('\n\n')[0])
  for (let index = 1; index <= words.length; index += 1) {
    at += 400
    out.push([at, (st) => ({ ...st, phase: 'waiting', answer: words.slice(0, index).join('') })])
  }
  at += 600
  out.push([at, (st) => ({ ...st, running: false })])
  return out
}

function useLive(play: number) {
  const [state, setState] = useState<LiveState>(LIVE_EMPTY)
  useEffect(() => {
    setState(LIVE_EMPTY)
    const timers = liveScript().map(([ms, step]) => setTimeout(() => setState(step), ms))
    return () => timers.forEach(clearTimeout)
  }, [play])
  return state
}

function liveSegments(state: LiveState): SegmentModel[] {
  const segments: SegmentModel[] = []
  const thinking = state.running && state.phase === 'thinking' && state.current !== undefined
  const steps: StepSpec[] = [...state.done]
  if (state.current && state.phase === 'calling') {
    steps.push({ ...state.current, call: { ...state.current.call, status: 'executing', durationMs: undefined, endTime: undefined, result: undefined, startTime: Date.now() } as ProjectedToolCall })
  }
  if (steps.length > 0 || thinking) {
    if (steps.length > 0) {
      segments.push(toolGroup(steps, state.running, thinking))
    }
  }
  if (state.answer) {
    segments.push({ kind: 'rich-text', blocks: [], offsets: [], live: state.running, text: state.answer })
  }
  if (thinking && steps.length === 0) {
    segments.push({ kind: 'thinking', blocks: [], tail: '', live: true, thinking: true, preview: '', latest: '' })
  }
  return segments
}

const LAYOUTS = [
  { value: 'today' as const, label: '今天' },
  { value: 'draft' as const, label: '草案' },
  { value: 'trim' as const, label: '草案 · 裁行距' },
  { value: 'rhythm' as const, label: '半行韵律' },
]
const TIERS = [
  { value: 'compact' as const, label: '紧凑' },
  { value: 'standard' as const, label: '标准' },
  { value: 'relaxed' as const, label: '舒展' },
]
const LINES = [
  { value: 'tip' as const, label: 'A 只在提示里' },
  { value: 'dim' as const, label: 'B 淡色行号' },
  { value: 'joined' as const, label: 'C 行号连下划线' },
  { value: 'pill' as const, label: 'D 行号小标签' },
  { value: 'body' as const, label: 'E 正文字名 + 等宽行号' },
]
const PROCS = [
  { value: 'now' as const, label: 'A 现在·上滚' },
  { value: 'fade' as const, label: 'B 原地淡换' },
  { value: 'blur' as const, label: 'C 柔焦上浮' },
  { value: 'wipe' as const, label: 'D 从左写出' },
  { value: 'push' as const, label: 'E 横向推入' },
]
const TYPES = [
  { value: 'today' as const, label: '今天' },
  { value: 'draft' as const, label: '草案' },
]

export function ChatLayoutLab() {
  const [layout, setLayout] = useState<Layout>('trim')
  const [tier, setTier] = useState<ReadingPresetId>('standard')
  const [line, setLine] = useState<LineMode>('dim')
  const [type, setType] = useState<TypeMode>('draft')
  const [proc, setProc] = useState<ProcMode>('now')
  const [ruler, setRuler] = useState(true)
  const [play, setPlay] = useState(0)
  const live = useLive(play)
  useEffect(() => {
    if (live.running) return
    const timer = setTimeout(() => setPlay((n) => n + 1), 1500)
    return () => clearTimeout(timer)
  }, [live.running])

  const vars = useMemo(() => readingVars({ ...READING_PRESETS[tier], measure: 87 }) as CSSProperties, [tier])
  const liveSegs = liveSegments(live)
  const deps = [layout, tier, line, type]

  return (
    <main className={s.page}>
      <header className={s.controls}>
        <div className={s.title}>聊天区排版 · 样例 <span className={s.hint}>思考不展示内容，只在头行显示「思考中」</span></div>
        <span className={s.control}>间距<Segmented options={LAYOUTS} value={layout} onChange={setLayout} label="间距" /></span>
        <span className={s.control}>档位<Segmented options={TIERS} value={tier} onChange={setTier} label="档位" /></span>
        <span className={s.control}>字体分类<Segmented options={TYPES} value={type} onChange={setType} label="字体分类" /></span>
        <span className={s.control}>行号<Segmented options={LINES} value={line} onChange={setLine} label="行号" /></span>
        <span className={s.control}>头信息变换<Segmented options={PROCS} value={proc} onChange={setProc} label="头信息变换" /></span>
        <Button size="sm" variant="ghost" onClick={() => setRuler((v) => !v)}>{ruler ? '隐藏读数' : '显示读数'}</Button>
        <Button size="sm" onClick={() => setPlay((n) => n + 1)}>重放进行中</Button>
      </header>

      <div
        className={s.lab}
        data-layout={layout === 'today' ? 'today' : 'draft'}
        data-trim={layout === 'trim' || layout === 'rhythm' ? '' : undefined}
        data-rhythm={layout === 'rhythm' ? '' : undefined}
        data-line={line}
        data-proc={proc}
        data-type={type}
        data-reading-preview=""
        style={vars}
      >
        <Frame label="进行中(自动循环播放)" ruler={ruler} deps={[...deps, live]}>
          <div className={chat.column} data-lab-column="">
            <UserMsg>登录页偶尔白屏，帮我修一下</UserMsg>
            <Reply key={play} id={`lab-live-${play}`} segments={liveSegs} streaming={live.running} />
          </div>
        </Frame>

        <Frame label="单个工具(点一行展开)" ruler={false} deps={deps}>
          <div className={`${s.gallery} typeset`}>
            {GALLERY.map((spec) => (
              <GalleryTool key={spec.call.id} spec={spec} />
            ))}
          </div>
        </Frame>

        <Frame label="一轮问答 + 续问(落定)" ruler={ruler} deps={deps}>
          <div className={chat.column} data-lab-column="">
            <UserMsg>登录页偶尔白屏，帮我修一下</UserMsg>
            <Reply id="lab-done" segments={DONE_REPLY} streaming={false} />
            <UserMsg>个人页会不会也有这个问题？</UserMsg>
            <Reply id="lab-follow" segments={FOLLOW_REPLY} streaming={false} />
          </div>
        </Frame>

      </div>
    </main>
  )
}
