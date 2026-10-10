#!/usr/bin/env node
// assembly:gate(新包)—— 模块级 `let` 零基线(v3 §7.5「没有全局当前实例」;旧包的同名门是棘轮,新包从第一天就是硬闸,没有豁免)。
//
// 口径与旧门相同:非测试 `.ts` 文件里**顶格**的 `let ` 或 `export let `;函数体里的局部 `let` 一律缩进。
// 模块要状态,在首次用到时经一只 `const` 持有器建,或挂在 `Backend` 实例上由 `own()` 拆。
//
// 用法:node scripts/next-gate/assembly-gate.mjs [--list | --self-test]
import { BACKEND_NEXT, CONTRACT, blankComments, expectHits, isMain, listSourceFiles, readSource, repoRoot, report, withFixture } from './lib/next-structure.mjs'

export function check(root = repoRoot) {
  const violations = []
  let scanned = 0
  for (const pkg of [BACKEND_NEXT, CONTRACT]) {
    const files = listSourceFiles(root, pkg)
    scanned += files.length
    for (const file of files) {
      blankComments(readSource(root, file)).split('\n').forEach((text, index) => {
        if (/^(export\s+)?let\s/.test(text)) violations.push({ file, line: index + 1, message: `模块级 let:${text.trim().slice(0, 60)}` })
      })
    }
  }
  return { violations, scanned }
}

function selfTest() {
  withFixture({ [`${BACKEND_NEXT}/session/session-run.ts`]: "let current = null\nexport let count = 0\nfunction f() {\n  let local = 1\n}\n// let inComment = 2\n" },
    (root) => expectHits('assembly-gate', '脏夹具', check(root).violations, 2))
  withFixture({ [`${BACKEND_NEXT}/session/session-run.ts`]: "const holder = { value: null }\nfunction f() {\n  let local = 1\n}\n" },
    (root) => expectHits('assembly-gate', '干净夹具', check(root).violations, 0))
  console.log('[assembly-gate] self-test ok')
}

if (isMain(import.meta.url)) {
  const args = process.argv.slice(2)
  if (args.includes('--self-test')) { selfTest(); process.exit(0) }
  const { violations, scanned } = check()
  process.exit(report('assembly-gate(next)', violations, { list: args.includes('--list'), scanned, rule: '新包不写模块级 let;状态在首次用到时经 const 持有器建,或挂在 Backend 实例上 own()。' }))
}
