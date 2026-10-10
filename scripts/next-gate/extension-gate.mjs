#!/usr/bin/env node
// extension:gate —— 扩展只经 api 碰核心(v3 §2.5)。
//
// `packages/backend-next/extensions/<id>/` 里的非测试文件,每条 import 判:
//   ① 相对路径不出自己的目录,例外只有一种:`import type` 引别的扩展的入口 `../<other>/<other>-extension.js`(拿它的 exports 类型;
//      运行期拿对方 exports 走 `api.extensions.use('<other>')`);
//   ② 包说明符里,`@onething/backend-next/*` 只许 `@onething/backend-next/extension`(类型与 `defineExtension`);其余子路径与裸包名都红
//      —— 核心能力一律经 `api`,不许 import `session/`、`toolkit/` 这些功能;
//   ③ `@onething/contract/*` 与 npm 包放行(扩展可以带自己的依赖,如 yaml 解析器)。
// 另判:④ 每只扩展目录必须有入口 `<id>-extension.ts`。
//
// 用法:node scripts/next-gate/extension-gate.mjs [--list | --self-test]
import fs from 'node:fs'
import path from 'node:path'
import {
  BACKEND_NEXT, EXTENSIONS_DIR, expectHits, extensionEntryOf, extensionOf, importSpecifiers, isMain, listExtensionIds,
  listSourceFiles, readSource, repoRoot, report, resolveRelative, withFixture,
} from './lib/next-structure.mjs'

export function check(root = repoRoot) {
  const violations = []
  const files = listSourceFiles(root, `${BACKEND_NEXT}/${EXTENSIONS_DIR}`).filter((f) => extensionOf(f))
  for (const id of listExtensionIds(root)) {
    if (!fs.existsSync(path.join(root, extensionEntryOf(id)))) violations.push({ file: `${BACKEND_NEXT}/${EXTENSIONS_DIR}/${id}/`, message: `缺入口 ${id}-extension.ts` })
  }
  for (const file of files) {
    const id = extensionOf(file)
    const home = `${BACKEND_NEXT}/${EXTENSIONS_DIR}/${id}/`
    for (const imp of importSpecifiers(readSource(root, file))) {
      const { specifier, line, typeOnly } = imp
      const resolved = resolveRelative(file, specifier)
      if (resolved) {
        if (resolved.startsWith(home)) continue
        const other = extensionOf(resolved)
        if (other && typeOnly && resolved === extensionEntryOf(other)) continue
        violations.push({ file, line, message: other
          ? `引了别的扩展的内部:${specifier}(只许 import type 它的入口,运行期用 api.extensions.use)`
          : `相对 import 出了扩展目录:${specifier}(核心能力经 api)` })
        continue
      }
      if (specifier === '@onething/backend-next' || (specifier.startsWith('@onething/backend-next/') && specifier !== '@onething/backend-next/extension')) {
        violations.push({ file, line, message: `扩展不 import 核心功能:${specifier}(只许 @onething/backend-next/extension)` })
      }
    }
  }
  return { violations, scanned: files.length }
}

function selfTest() {
  const ext = (id, name) => `${BACKEND_NEXT}/${EXTENSIONS_DIR}/${id}/${name}`
  const dirty = {
    [ext('title', 'title-extension.ts')]: [
      "import { defineExtension } from '@onething/backend-next/extension'", // ok
      "import { Session } from '@onething/backend-next/session'", // ②
      "import { x } from '@onething/backend-next'", // ②
      "import { y } from '../../session/session-run.js'", // ①
      "import type { SearchExports } from '../search/search-extension.js'", // ok(type 引入口)
      "import { z } from '../search/search-index.js'", // ①(别的扩展内部)
      "import yaml from 'yaml'", // ③ ok
      "import { c } from '@onething/contract/title'", // ③ ok
    ].join('\n'),
    [ext('search', 'search-extension.ts')]: '',
    [ext('search', 'search-index.ts')]: '',
    [`${BACKEND_NEXT}/${EXTENSIONS_DIR}/noentry/noentry-state.ts`]: '', // ④
  }
  withFixture(dirty, (root) => expectHits('extension-gate', '脏夹具', check(root).violations, 5))
  const clean = {
    [ext('title', 'title-extension.ts')]: "import { defineExtension } from '@onething/backend-next/extension'\nimport { fold } from './title-fold.js'\nimport type { SearchExports } from '../search/search-extension.js'\n",
    [ext('title', 'title-fold.ts')]: '',
    [ext('search', 'search-extension.ts')]: '',
  }
  withFixture(clean, (root) => expectHits('extension-gate', '干净夹具', check(root).violations, 0))
  console.log('[extension-gate] self-test ok')
}

if (isMain(import.meta.url)) {
  const args = process.argv.slice(2)
  if (args.includes('--self-test')) { selfTest(); process.exit(0) }
  const { violations, scanned } = check()
  process.exit(report('extension-gate', violations, { list: args.includes('--list'), scanned, rule: '扩展只 import 自己的兄弟、@onething/backend-next/extension、@onething/contract/*、npm 包;别的扩展只 import type 其入口。' }))
}
