#!/usr/bin/env node
// entry:gate(新包)—— 只经入口(根 CLAUDE.md §4「入口规矩」搬到 `packages/backend-next` 的核心部分;扩展目录由 extension-gate 管)。
//
// 核心非测试文件(包根散文件、`http-server/`、各功能目录),每条 import 判一条:
//   ① 相对路径不许出包:解析结果必须仍在 `packages/backend-next/` 里;
//   ② 功能内只引兄弟:功能 A 里的文件,相对 import 只许落在 A 自己的目录(含子目录)里,且不许是 A 自己的入口 `A/A.ts`;
//   ③ 功能外只引入口:包根与 `http-server/` 的文件,相对 import 进了某功能目录时只许是 `<功能>/<功能>.ts`;
//      别的功能用包说明符 `@onething/backend-next/<功能>`,所以功能里相对 import 到别的功能一律红(落到 ②);
//   ④ 包说明符 `@onething/backend-next[/<子路径>]` 必须是 `package.json` exports 里的精确键,且键的目标是 `<功能>/<功能>.ts`
//      或包根文件;裸的 `@onething/backend-next` 只在 exports 有 "." 时放行;
//   ⑤ 进程入口(`*-standalone-main.ts`)不许被任何文件 import。
// 测试文件不扫(测试打替身要进内部文件,规矩由测试自己守)。
//
// 用法:node scripts/next-gate/entry-gate.mjs [--list | --self-test]
import fs from 'node:fs'
import path from 'node:path'
import {
  BACKEND_NEXT, EXTENSIONS_DIR, PROCESS_ENTRY_PATTERN, expectHits, extensionOf, featureEntryOf, featureOf, importSpecifiers,
  isMain, listSourceFiles, readSource, repoRoot, report, resolveRelative, withFixture,
} from './lib/next-structure.mjs'

function readExports(root) {
  const manifest = path.join(root, BACKEND_NEXT, 'package.json')
  if (!fs.existsSync(manifest)) return {}
  return JSON.parse(fs.readFileSync(manifest, 'utf8')).exports ?? {}
}

export function check(root = repoRoot) {
  const exportsMap = readExports(root)
  const files = listSourceFiles(root, BACKEND_NEXT).filter((f) => !extensionOf(f) && !f.startsWith(`${BACKEND_NEXT}/${EXTENSIONS_DIR}/`))
  const violations = []
  for (const file of files) {
    const feature = featureOf(file)
    for (const imp of importSpecifiers(readSource(root, file))) {
      const { specifier, line } = imp
      const resolved = resolveRelative(file, specifier)
      if (resolved) {
        if (!resolved.startsWith(`${BACKEND_NEXT}/`)) { violations.push({ file, line, message: `相对 import 出了包:${specifier}` }); continue }
        if (PROCESS_ENTRY_PATTERN.test(resolved)) { violations.push({ file, line, message: `import 了进程入口:${specifier}` }); continue }
        const target = featureOf(resolved)
        if (feature) {
          if (target !== feature) violations.push({ file, line, message: `功能内相对 import 出了功能目录:${specifier}(别的功能用 @onething/backend-next/<功能>)` })
          else if (resolved === featureEntryOf(feature)) violations.push({ file, line, message: '功能内不引自家入口,直接引声明那个名字的兄弟文件' })
        } else if (target && resolved !== featureEntryOf(target)) {
          violations.push({ file, line, message: `从功能外引了 ${target} 的内部文件:${specifier}(只许引 ${target}/${target}.ts)` })
        }
        continue
      }
      if (specifier === '@onething/backend-next' || specifier.startsWith('@onething/backend-next/')) {
        const key = specifier === '@onething/backend-next' ? '.' : `./${specifier.slice('@onething/backend-next/'.length)}`
        const target = exportsMap[key]
        if (!target) { violations.push({ file, line, message: `exports 里没有这把键:${specifier}` }); continue }
        const targetRel = `${BACKEND_NEXT}/${target.replace(/^\.\//, '')}`
        const targetFeature = featureOf(targetRel)
        if (targetFeature && targetRel !== featureEntryOf(targetFeature)) violations.push({ file, line, message: `exports 键「${key}」指向了功能内部文件 ${target},只许指 <功能>/<功能>.ts` })
        if (feature && targetFeature === feature) violations.push({ file, line, message: '功能内不经包说明符引自家入口' })
      }
    }
  }
  return { violations, scanned: files.length }
}

function selfTest() {
  const pkg = { [`${BACKEND_NEXT}/package.json`]: JSON.stringify({ exports: { './session': './session/session.ts', './toolkit/toolkit-runner': './toolkit/toolkit-runner.ts' } }) }
  const dirty = {
    ...pkg,
    [`${BACKEND_NEXT}/session/session-run.ts`]: [
      "import { a } from '../toolkit/toolkit-runner.js'", // ② 出功能目录
      "import { b } from './session.js'", // ② 自家入口
      "import { c } from '../../shared/x.js'", // ① 出包
      "import { d } from '@onething/backend-next/toolkit/toolkit-runner'", // ④ 键指向内部文件
      "import { e } from '@onething/backend-next/nothing'", // ④ 无此键
      "import { f } from '@onething/backend-next/session'", // ④ 自家入口
      "import { g } from './session-steering.js'", // ok
    ].join('\n'),
    [`${BACKEND_NEXT}/backend.ts`]: "import { h } from './session/session-run.js'\nimport { i } from './backend-standalone-main.js'\nimport { j } from './session/session.js'\n", // ③ ⑤
    [`${BACKEND_NEXT}/backend-standalone-main.ts`]: "import { k } from './backend.js'\n",
  }
  withFixture(dirty, (root) => expectHits('entry-gate', '脏夹具', check(root).violations, 8))
  const clean = {
    ...pkg,
    [`${BACKEND_NEXT}/session/session-run.ts`]: "import { g } from './session-steering.js'\nimport { t } from '@onething/backend-next/toolkit'\n",
    [`${BACKEND_NEXT}/backend.ts`]: "import { j } from './session/session.js'\nimport { s } from './http-server/http-server.js'\n",
    [`${BACKEND_NEXT}/http-server/http-server.ts`]: "import { d } from './http-server-dispatcher.js'\n",
  }
  withFixture({ ...clean, [`${BACKEND_NEXT}/package.json`]: JSON.stringify({ exports: { './session': './session/session.ts', './toolkit': './toolkit/toolkit.ts' } }) },
    (root) => expectHits('entry-gate', '干净夹具', check(root).violations, 0))
  console.log('[entry-gate] self-test ok')
}

if (isMain(import.meta.url)) {
  const args = process.argv.slice(2)
  if (args.includes('--self-test')) { selfTest(); process.exit(0) }
  const { violations, scanned } = check()
  process.exit(report('entry-gate(next)', violations, { list: args.includes('--list'), scanned, rule: '功能外只引 <功能>/<功能>.ts(经 exports 精确键);功能内只引兄弟、不引自家入口;进程入口不被 import。' }))
}
