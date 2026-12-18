#!/usr/bin/env node

import { BACKEND_NEXT, CLIENT_NEXT, CLI_NEXT, CONTRACT, expectHits, isMain, isTestPath, listSourceFiles, readSource, repoRoot, report, withFixture } from './lib/next-structure.mjs'

const ROOTS = [BACKEND_NEXT, CONTRACT, CLIENT_NEXT, CLI_NEXT, 'apps/desktop-react/src']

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
  { pattern: /\bhistory_read\b/g, instead: '读主聊天用 read #0,读线程用 thread_read { thread, fromMessageId }' },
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
  }
  withFixture(dirty, (root) => expectHits('retired-name-gate', '脏夹具', check(root).violations, 9))
  const clean = {
    [`${BACKEND_NEXT}/session/session-run.ts`]: "const start = { environmentHash, environment: { blocks } }\nstages.transform('memory', run)\n",
    'apps/desktop-react/src/data/next/models-next.ts': 'await task.queries.describe({ id })\nawait models.commands.setThinking({ level })\nsidebar.setWorkdir(id)\n',
    [`${BACKEND_NEXT}/session/__tests__/session-old.test.ts`]: "append({ type: 'session/model-changed', data })\n",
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
