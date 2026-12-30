#!/usr/bin/env node

import { BACKEND_NEXT, CLIENT_NEXT, CLI_NEXT, CONTRACT, EXTENSION_SDK, expectHits, isMain, isTestPath, listSourceFiles, readSource, repoRoot, report, withFixture } from './lib/next-structure.mjs'

const ROOTS = [BACKEND_NEXT, CONTRACT, CLIENT_NEXT, CLI_NEXT, EXTENSION_SDK, 'apps/desktop-react/src']

const RETIRED = [
  { pattern: /SessionEnvironment/g, instead: '会话的身份、设置、打开表、内存都在 SessionTask 上(contract/stages.ts)' },
  { pattern: /session-environment/g, instead: 'session/session-task.ts' },
  { pattern: /environment-changed/g, instead: '信号 task.changed(contract/task.ts)' },
  { pattern: /environmentSources/g, instead: '查询 session.memorySources' },
  { pattern: /\bsession\.queries\.environment\b/g, instead: '查询 task.describe' },
  { pattern: /\bapi\.environment\b/g, instead: 'api.sessions.task 与 api.sessions.invalidate' },
  { pattern: /\b(?:transform|transformSync|observe)\(\s*['"]environment['"]/g, instead: '阶段 settings 与 memory' },
  { pattern: /\.commands\.set(?:Model|Yolo|Workdir)\b/g, instead: '命令 session.configure,set 里写 model / yolo / workdir' },
  { pattern: /\btype:\s*['"]session\/(?:workdir|model|yolo)-changed['"]/g, productOnly: true, instead: '记录 session/configured(旧记录只读不写)' },
  { pattern: /\bhistory_read\b/g, instead: '读主聊天用 read #0,读线程用 read #T<n>' },
  { pattern: /contract\/background\b|\bbackgroundContract\b/g, instead: '转到后台的调用在进程表里:task.list 的 call 行,停用 task.stop、清用 task.clear' },
  { pattern: /['"]background\.output['"]/g, instead: '调用的输出写进 outputs 里的文件(task 行的 output),模型用 read #号 读' },
  { pattern: /\bBackgroundCommands\b|\bBackgroundCommandFact\b/g, instead: 'process/process-calls.ts 的 DetachedCalls 与 contract/stages.ts 的 CallFact' },
  { pattern: /\bBASH_DEFAULT_TIMEOUT_SECONDS\b/g, instead: 'TOOL_WAIT_DEFAULT_SECONDS:等到点不杀,转到后台' },
  { pattern: /\bargs:\s*\{\s*command:[^}]*\b(?:timeout|background):/g, instead: 'bash 只收 command 与 wait;wait: 0 马上转到后台' },
  { pattern: /\bProcessTool\b/g, instead: '起命令经 ctx.sys.start(toolkit/toolkit-gate.ts)' },
  { pattern: /\baskPermission\b/g, instead: 'ctx.sys.ask({ kind, title }),没放行抛 ToolDeniedError' },
  { pattern: /\b(?:refuseArgs|TableQuestion|readOnlyEffects)\b/g, instead: '能不能做由 ctx.sys 在动手那一刻判(toolkit/toolkit-gate.ts)' },
]

export function check(root = repoRoot) {
  const violations = []
  let scanned = 0
  for (const sourceRoot of ROOTS) {
    const files = listSourceFiles(root, sourceRoot, { includeTests: true })
    scanned += files.length
    for (const file of files) {
      readSource(root, file).split('\n').forEach((text, index) => {
        for (const { pattern, instead, productOnly } of RETIRED) {
          if (productOnly && isTestPath(file)) continue
          for (const [found] of text.matchAll(pattern)) violations.push({ file, line: index + 1, message: `旧名字「${found}」已经去掉了,改用:${instead}` })
        }
      })
    }
  }
  return { violations, scanned }
}

function selfTest() {
  const dirty = {
    [`${BACKEND_NEXT}/session/session-run.ts`]: [
      "import type { SessionEnvironment } from '@onething/contract/stages'",
      "import { x } from './session-environment.js'",
      "api.environment.invalidate()",
      "stages.transform('environment', run)",
    ].join('\n'),
    [`${CONTRACT}/session.ts`]: "const signals = { 'session.environment-changed': z.object({}), environmentSources: 1 }\n",
    'apps/desktop-react/src/data/next/models-next.ts': 'await session.queries.environment({ sessionId })\nawait client.commands.setYolo({ sessionId })\n',
    [`${BACKEND_NEXT}/session/session-sessions.ts`]: "append({ type: 'session/model-changed', data })\n",
    [`${BACKEND_NEXT}/toolkit/__tests__/toolkit-old.test.ts`]: [
      "import { backgroundContract } from '@onething/contract/background'",
      "feed.signal('background.output', payload)",
      "const table = new BackgroundCommands(options)",
      "const seconds = BASH_DEFAULT_TIMEOUT_SECONDS",
      "toolCalls: [{ id: 'b1', name: 'bash', args: { command: 'sleep 30', background: true } }]",
      "class Old extends ProcessTool { refuseArgs() { return ctx.askPermission('x') } }",
    ].join('\n'),
  }
  withFixture(dirty, (root) => expectHits('retired-name-gate', '脏夹具', check(root).violations, 18))
  const clean = {
    [`${BACKEND_NEXT}/session/session-run.ts`]: "const start = { environmentHash, environment: { blocks } }\nstages.transform('memory', run)\n",
    'apps/desktop-react/src/data/next/models-next.ts': 'await task.queries.describe({ id })\nawait models.commands.setThinking({ level })\nsidebar.setWorkdir(id)\n',
    [`${BACKEND_NEXT}/session/__tests__/session-old.test.ts`]: "append({ type: 'session/model-changed', data })\n",
    [`${BACKEND_NEXT}/extensions/terminal/terminal-parse.ts`]: "const node = { kind: 'command', background: true }\nclass NextBackgroundCommands {}\n",
  }
  withFixture(clean, (root) => expectHits('retired-name-gate', '干净夹具', check(root).violations, 0))
  console.log('[retired-name-gate] self-test ok')
}

if (isMain(import.meta.url)) {
  const args = process.argv.slice(2)
  if (args.includes('--self-test')) { selfTest(); process.exit(0) }
  const { violations, scanned } = check()
  process.exit(report('retired-name-gate', violations, { list: args.includes('--list'), scanned, rule: '一次换干净:新名字落地时旧名字同期删光,不留两套;每期删掉的名字加进这道门的 RETIRED 表(docs/design/rewrite-2026-10/task-model.md §9)。' }))
}
