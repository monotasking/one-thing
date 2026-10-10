#!/usr/bin/env node
// stage:gate —— 阶段只在对应的原语文件里发(v3 §2.5 ②、§3.3「由哪个原语发」;交接 §5 第 9 条;`environment` 相位按交接 U15 由会话环境的重算发)。
//
// 判据(核心非测试文件;扩展目录另判执行体那一条):
//   ① `stages.transform('<阶段>'…)` / `stages.observe('<阶段>'…)` 只许出现在下表那只文件里,别处一处就红;
//   ② 阶段名必须是字面量:核心里 `stages.transform(` / `stages.observe(` 第一个参数不是字符串字面量就红
//      (`extension/` 目录除外 —— 宿主自己实现这两只方法,参数是变量);
//   ③ 执行体文件(`*-executor.ts`、`session/session-local-loop.ts`)里零出现 `stages.`:循环只串原语,阶段由原语发。
// v3 §2.5 的另外两条(`STAGES` 表与 §3.3 markdown 一致、执行体清单 `uses` 与真调一致)等 S0-2 / S0-3 有了类型与假 handle 再加。
//
// 用法:node scripts/next-gate/stage-gate.mjs [--list | --self-test]
import {
  BACKEND_NEXT, EXECUTOR_FILE_PATTERN, EXTENSIONS_DIR, blankComments, expectHits, extensionOf, isMain, listSourceFiles,
  readSource, repoRoot, report, withFixture,
} from './lib/next-structure.mjs'

/** 阶段 → 发它的原语文件(相对包根)。改这张表 = 改 v3 §3.3,两边一起改。 */
export const STAGE_HOME = {
  environment: 'session/session-environment.ts',
  plan: 'session/session-run.ts',
  settle: 'session/session-run.ts',
  view: 'session/session-model-view.ts',
  'request.before': 'provider-call/provider-call-stream.ts',
  'request.after': 'provider-call/provider-call-stream.ts',
  'part.chunk': 'provider-call/provider-call-stream.ts',
  'part.end': 'provider-call/provider-call-stream.ts',
  'toolCall.before': 'toolkit/toolkit-runner.ts',
  'toolCall.after': 'toolkit/toolkit-runner.ts',
}

const CALL = /\bstages\.(transform|observe)\(\s*(?:(['"`])([^'"`\n]*)\2|([^\s'"`)]))/g

export function check(root = repoRoot) {
  const files = listSourceFiles(root, BACKEND_NEXT)
  const violations = []
  for (const file of files) {
    const inPackage = file.slice(BACKEND_NEXT.length + 1)
    const text = blankComments(readSource(root, file))
    const lineOf = (index) => text.slice(0, index).split('\n').length
    if (EXECUTOR_FILE_PATTERN.test(file)) {
      for (const match of text.matchAll(/\bstages\./g)) violations.push({ file, line: lineOf(match.index), message: '执行体里出现了 stages.:循环只串原语,阶段由原语发' })
      continue
    }
    if (extensionOf(file) || inPackage.startsWith(`${EXTENSIONS_DIR}/`)) continue
    for (const match of text.matchAll(CALL)) {
      const line = lineOf(match.index)
      if (match[4] !== undefined) {
        if (!inPackage.startsWith('extension/')) violations.push({ file, line, message: `stages.${match[1]} 的阶段名不是字面量` })
        continue
      }
      const stage = match[3]
      const home = STAGE_HOME[stage]
      if (!home) violations.push({ file, line, message: `未知阶段「${stage}」(认的只有 ${Object.keys(STAGE_HOME).join(' / ')})` })
      else if (home !== inPackage) violations.push({ file, line, message: `阶段「${stage}」只许在 ${home} 里发` })
    }
  }
  return { violations, scanned: files.length }
}

function selfTest() {
  const dirty = {
    [`${BACKEND_NEXT}/session/session-run.ts`]: "await stages.transform('plan', p)\nawait stages.transform('view', v) // 错地方\n",
    [`${BACKEND_NEXT}/session/session-local-loop.ts`]: "const x = stages.observe('settle', s) // 执行体\n",
    [`${BACKEND_NEXT}/extensions/acp/acp-executor.ts`]: "stages.transform('plan', p)\n",
    [`${BACKEND_NEXT}/toolkit/toolkit-runner.ts`]: "stages.transform(stageName, data) // 非字面量\nstages.transform('toolCall.before', c)\nstages.observe('bogus', c)\n",
    [`${BACKEND_NEXT}/extension/extension-host.ts`]: 'async transform(stage, data) { return this.run(stages.transform(stage, data)) }\n',
    [`${BACKEND_NEXT}/extensions/title/title-extension.ts`]: "api.stages.observe('settle', fn)\n",
  }
  withFixture(dirty, (root) => expectHits('stage-gate', '脏夹具', check(root).violations, 5))
  const clean = {
    [`${BACKEND_NEXT}/session/session-run.ts`]: "await stages.transform('plan', p)\nstages.observe('settle', s)\n",
    [`${BACKEND_NEXT}/provider-call/provider-call-stream.ts`]: "stages.transform('request.before', r); stages.observe('part.chunk', c)\n",
    [`${BACKEND_NEXT}/session/session-local-loop.ts`]: 'await h.view.history(); await h.models.stream(req)\n',
  }
  withFixture(clean, (root) => expectHits('stage-gate', '干净夹具', check(root).violations, 0))
  console.log('[stage-gate] self-test ok')
}

if (isMain(import.meta.url)) {
  const args = process.argv.slice(2)
  if (args.includes('--self-test')) { selfTest(); process.exit(0) }
  const { violations, scanned } = check()
  process.exit(report('stage-gate', violations, { list: args.includes('--list'), scanned, rule: '阶段由原语发:plan / settle 在 session-run.ts,view 在 session-model-view.ts,request / part 在 provider-call-stream.ts,toolCall 在 toolkit-runner.ts;执行体零阶段调用。' }))
}
