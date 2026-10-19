#!/usr/bin/env node

import fs from 'node:fs'
import path from 'node:path'
import ts from 'typescript'
import { BACKEND_NEXT, isMain, repoRoot, report } from './lib/next-structure.mjs'

export const FIXTURE = 'scripts/next-gate/trust-gate/trust-fixture.ts'
const TRUST_TYPES = `${BACKEND_NEXT}/extension/extension-trust.ts`
const TSCONFIG = 'tsconfig.next.json'
const DIRECTIVE = '// @ts-expect-error'
const MIN_EXPECTATIONS = 9
const UNUSED_DIRECTIVE = 2578

function compilerOptions(root) {
  const parsed = ts.getParsedCommandLineOfConfigFile(path.join(root, TSCONFIG), {}, {
    ...ts.sys,
    onUnRecoverableConfigFileDiagnostic: (diagnostic) => { throw new Error(ts.flattenDiagnosticMessageText(diagnostic.messageText, ' ')) },
  })
  return { ...parsed.options, noEmit: true }
}

export function check(root = repoRoot, overrides = {}) {
  const options = compilerOptions(root)
  const host = ts.createCompilerHost(options, true)
  const readSource = host.getSourceFile.bind(host)
  const overridden = new Map(Object.entries(overrides).map(([relative, text]) => [path.join(root, relative), text]))
  host.getSourceFile = (file, languageVersion, ...rest) => {
    const text = overridden.get(path.resolve(file))
    return text === undefined ? readSource(file, languageVersion, ...rest) : ts.createSourceFile(file, text, languageVersion, true)
  }
  const fixture = path.join(root, FIXTURE)
  const program = ts.createProgram({ rootNames: [fixture], options, host })
  const source = program.getSourceFile(fixture)
  if (source === undefined) return { violations: [{ file: FIXTURE, message: '夹具不在' }], scanned: 0 }
  const diagnostics = [...program.getOptionsDiagnostics(), ...program.getGlobalDiagnostics(), ...program.getSyntacticDiagnostics(source), ...program.getSemanticDiagnostics(source)]
  const violations = diagnostics.map((diagnostic) => ({
    code: diagnostic.code,
    file: diagnostic.file ? path.relative(root, diagnostic.file.fileName) : TSCONFIG,
    line: diagnostic.file && diagnostic.start !== undefined ? diagnostic.file.getLineAndCharacterOfPosition(diagnostic.start).line + 1 : undefined,
    message: ts.flattenDiagnosticMessageText(diagnostic.messageText, ' '),
  }))
  const expectations = source.text.split('\n').filter((line) => line.trim() === DIRECTIVE).length
  if (expectations < MIN_EXPECTATIONS) violations.push({ file: FIXTURE, message: `夹具里只有 ${expectations} 条 @ts-expect-error,少于 ${MIN_EXPECTATIONS} 条:裁剪断言被删了` })
  return { violations, scanned: 1, expectations }
}

function mutate(root, relative, replacements) {
  let text = fs.readFileSync(path.join(root, relative), 'utf8')
  for (const [from, to] of replacements) {
    if (!text.includes(from)) throw new Error(`[trust-gate] self-test 的变异锚点不在 ${relative} 里:${JSON.stringify(from)},请同步本脚本`)
    text = text.replace(from, to)
  }
  return { [relative]: text }
}

function expectRed(label, violations) {
  if (violations.length === 0) throw new Error(`[trust-gate] self-test「${label}」应该红,实际零命中`)
}

function selfTest() {
  const clean = check()
  if (clean.violations.length > 0) {
    throw new Error(`[trust-gate] self-test「原样的夹具」应该绿:\n${clean.violations.map((v) => `  ${v.file}:${v.line ?? ''} ${v.message}`).join('\n')}`)
  }
  expectRed('去掉夹具里第一条 @ts-expect-error', check(repoRoot, mutate(repoRoot, FIXTURE, [[`${DIRECTIVE}\n`, '']])).violations)
  const loosened = check(repoRoot, mutate(repoRoot, TRUST_TYPES, [
    ["T extends 'builtin' ? Stage : Exclude<Stage, 'view'>", 'Stage'],
    ["T extends 'builtin' ? Patch<S> : ThirdPartyPatch<S>", 'Patch<S>'],
  ]))
  const unused = loosened.violations.filter((v) => v.code === UNUSED_DIRECTIVE).length
  if (unused !== clean.expectations) {
    throw new Error(`[trust-gate] self-test「档位类型放开成 builtin」应该让全部 ${clean.expectations} 条 @ts-expect-error 都落空,实际落空 ${unused} 条:有断言报的错不是档位裁剪`)
  }
  console.log(`[trust-gate] self-test ok — ${clean.expectations} 条断言原样全中;去掉一条就红;档位类型放开后 ${unused} 条全部落空`)
}

if (isMain(import.meta.url)) {
  const args = process.argv.slice(2)
  if (args.includes('--self-test')) { selfTest(); process.exit(0) }
  const { violations, scanned } = check()
  process.exit(report('trust-gate', violations, { list: args.includes('--list'), scanned, rule: `user / dev 档在类型上就不能 transform / observe view、不能写 environment 的 executor / systemPrompt 与 turnSetup 的 reject / override.systemPrompt,builtin 不受限;${FIXTURE} 每条 @ts-expect-error 都要真报错、builtin 那几行要零错(改 ${TRUST_TYPES} 的档位类型或夹具,不删断言)。` }))
}
