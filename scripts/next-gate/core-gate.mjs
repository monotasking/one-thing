#!/usr/bin/env node

import {
  BACKEND_NEXT, EXTENSIONS_DIR, PROCESS_ENTRY_PATTERN, expectHits, extensionOf, importSpecifiers, isMain, listExtensionIds, listSourceFiles,
  readSource, repoRoot, report, resolveRelative, stringLiterals, withFixture,
} from './lib/next-structure.mjs'

export function check(root = repoRoot) {
  const ids = listExtensionIds(root)
  const files = listSourceFiles(root, BACKEND_NEXT).filter((file) => !extensionOf(file) && !file.startsWith(`${BACKEND_NEXT}/${EXTENSIONS_DIR}/`) && !PROCESS_ENTRY_PATTERN.test(file))
  const violations = []
  for (const file of files) {
    const source = readSource(root, file)
    for (const imp of importSpecifiers(source)) {
      const resolved = resolveRelative(file, imp.specifier)
      const intoExtensions = resolved
        ? resolved.startsWith(`${BACKEND_NEXT}/${EXTENSIONS_DIR}/`)
        : imp.specifier === `@onething/backend-next/${EXTENSIONS_DIR}` || imp.specifier.startsWith(`@onething/backend-next/${EXTENSIONS_DIR}/`)
      if (intoExtensions) violations.push({ file, line: imp.line, message: `核心 import 了扩展:${imp.specifier}` })
    }
    if (ids.length === 0) continue
    const specifiers = new Set(importSpecifiers(source).map((imp) => imp.specifier))
    for (const literal of stringLiterals(source)) {
      if (specifiers.has(literal.text)) continue
      const hit = ids.find((id) => literal.text === id || literal.text.includes(`ext/${id}/`) || literal.text.includes(`ext:${id}`))
      if (hit) violations.push({ file, line: literal.line, message: `核心里出现了扩展 id「${hit}」的字面量:${JSON.stringify(literal.text)}` })
    }
  }
  return { violations, scanned: files.length }
}

function selfTest() {
  const ext = `${BACKEND_NEXT}/${EXTENSIONS_DIR}/title/title-extension.ts`
  const dirty = {
    [ext]: 'export const titleExtension = { manifest: { id: "title" } }\n',
    [`${BACKEND_NEXT}/session/session-run.ts`]: [
      "import { titleExtension } from '../extensions/title/title-extension.js'",
      "import type { X } from '@onething/backend-next/extensions/title/title-extension'",
      "const t = 'title'",
      "const r = 'ext/title/result'",
      "// 注释里的 'title' 不算", "const ok = 'subtitle'",
    ].join('\n'),
    [`${BACKEND_NEXT}/session/__tests__/session-run.test.ts`]: "const t = 'title'\n",
  }
  withFixture(dirty, (root) => expectHits('core-gate', '脏夹具', check(root).violations, 4))
  const clean = {
    [ext]: 'export const titleExtension = {}\n',
    [`${BACKEND_NEXT}/session/session-run.ts`]: "import { stages } from '../extension/extension.js'\nconst ok = 'subtitle'\n",
    [`${BACKEND_NEXT}/${EXTENSIONS_DIR}/builtin-extensions.ts`]: "import { titleExtension } from './title/title-extension.js'\nexport const BUILTIN_EXTENSIONS = [titleExtension]\n",
    [`${BACKEND_NEXT}/backend-standalone-main.ts`]: "import { BUILTIN_EXTENSIONS } from './extensions/builtin-extensions.js'\nconst t = 'title'\n",
  }
  withFixture(clean, (root) => expectHits('core-gate', '干净夹具', check(root).violations, 0))
  console.log('[core-gate] self-test ok')
}

if (isMain(import.meta.url)) {
  const args = process.argv.slice(2)
  if (args.includes('--self-test')) { selfTest(); process.exit(0) }
  const { violations, scanned } = check()
  process.exit(report('core-gate', violations, { list: args.includes('--list'), scanned, rule: '核心不 import extensions/**、不写任何扩展 id 的字面量(进程入口 *-standalone-main.ts 除外,它按路径接线);要让核心认识一个新东西,加一个通用原语或阶段字段(交接 §8 ②),不点名。' }))
}
