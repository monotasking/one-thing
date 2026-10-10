#!/usr/bin/env node
// core:gate —— 核心里不出现任何扩展的名字(v3 §2.5;交接 §5 第 8 条)。
//
// 核心 = `packages/backend-next/` 里 `extensions/` 之外的全部非测试文件。两条一起判,任何一处命中就红:
//   ① 核心文件不 import `extensions/**`:相对路径解析进 `extensions/`,或说明符以 `@onething/backend-next/extensions` 开头,
//      静态 / 动态 / 只引类型都算(核心连扩展的类型都不该认识 —— 它读的是集合与阶段数据,不是某只扩展);
//   ② 核心文件的字符串字面量里不出现任何已登记扩展的 id:id 列表从 `extensions/` 的子目录名现读(加一只扩展自动纳入),
//      命中 = 字面量恰好等于 id,或含 `ext/<id>/`、`ext:<id>`(扩展自己的账本记录类型与来源标记)。注释不算(按 TypeScript 扫描器判)。
// 没有豁免名单:重写从空白开始,没有「还没搬完的功能」。
//
// 用法:node scripts/next-gate/core-gate.mjs [--list | --self-test]
import {
  BACKEND_NEXT, EXTENSIONS_DIR, expectHits, extensionOf, importSpecifiers, isMain, listExtensionIds, listSourceFiles,
  readSource, repoRoot, report, resolveRelative, stringLiterals, withFixture,
} from './lib/next-structure.mjs'

export function check(root = repoRoot) {
  const ids = listExtensionIds(root)
  const files = listSourceFiles(root, BACKEND_NEXT).filter((file) => !extensionOf(file) && !file.startsWith(`${BACKEND_NEXT}/${EXTENSIONS_DIR}/`))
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
    for (const literal of stringLiterals(source)) {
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
      "import { titleExtension } from '../extensions/title/title-extension.js'", // ① 相对
      "import type { X } from '@onething/backend-next/extensions/title/title-extension'", // ① 包说明符,只引类型也算
      "const t = 'title'", // ② 恰好等于
      "const r = 'ext/title/result'", // ② 账本记录类型
      "// 注释里的 'title' 不算", "const ok = 'subtitle'", // 不命中
    ].join('\n'),
    [`${BACKEND_NEXT}/session/__tests__/session-run.test.ts`]: "const t = 'title'\n", // 测试不扫
  }
  withFixture(dirty, (root) => expectHits('core-gate', '脏夹具', check(root).violations, 4))
  const clean = {
    [ext]: 'export const titleExtension = {}\n',
    [`${BACKEND_NEXT}/session/session-run.ts`]: "import { stages } from '../extension/extension.js'\nconst ok = 'subtitle'\n",
    [`${BACKEND_NEXT}/${EXTENSIONS_DIR}/builtin-extensions.ts`]: "import { titleExtension } from './title/title-extension.js'\nexport const BUILTIN_EXTENSIONS = [titleExtension]\n",
  }
  withFixture(clean, (root) => expectHits('core-gate', '干净夹具', check(root).violations, 0))
  console.log('[core-gate] self-test ok')
}

if (isMain(import.meta.url)) {
  const args = process.argv.slice(2)
  if (args.includes('--self-test')) { selfTest(); process.exit(0) }
  const { violations, scanned } = check()
  process.exit(report('core-gate', violations, { list: args.includes('--list'), scanned, rule: '核心不 import extensions/**、不写任何扩展 id 的字面量;要让核心认识一个新东西,加一个通用原语或阶段字段(交接 §8 ②),不点名。' }))
}
