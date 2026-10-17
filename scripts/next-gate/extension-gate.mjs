#!/usr/bin/env node

import fs from 'node:fs'
import path from 'node:path'
import {
  BACKEND_NEXT, EXTENSIONS_DIR, PROCESS_ENTRY_PATTERN, expectHits, extensionEntryOf, extensionOf, importSpecifiers, isMain, listExtensionIds,
  listSourceFiles, readSource, repoRoot, report, resolveRelative, withFixture,
} from './lib/next-structure.mjs'

const FORBIDDEN_NODE_MODULES = new Set(['node:fs', 'fs', 'node:fs/promises', 'fs/promises', 'node:child_process', 'child_process', 'node:worker_threads', 'worker_threads'])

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
      if (FORBIDDEN_NODE_MODULES.has(specifier) && !(PROCESS_ENTRY_PATTERN.test(file) && specifier.endsWith('worker_threads'))) {
        violations.push({ file, line, message: `扩展不直接碰文件系统、子进程与 Worker:${specifier}(文件经 api.storage / api.files,子进程经 api.process.spawn,Worker 经 api.process.worker)` })
      }
    }
  }
  return { violations, scanned: files.length }
}

function selfTest() {
  const ext = (id, name) => `${BACKEND_NEXT}/${EXTENSIONS_DIR}/${id}/${name}`
  const dirty = {
    [ext('title', 'title-extension.ts')]: [
      "import { defineExtension } from '@onething/backend-next/extension'",
      "import { Session } from '@onething/backend-next/session'",
      "import { x } from '@onething/backend-next'",
      "import { y } from '../../session/session-run.js'",
      "import type { SearchExports } from '../search/search-extension.js'",
      "import { z } from '../search/search-index.js'",
      "import yaml from 'yaml'",
      "import { c } from '@onething/contract/title'",
      "import fs from 'node:fs'",
      "import { spawn } from 'node:child_process'",
    ].join('\n'),
    [ext('search', 'search-extension.ts')]: '',
    [ext('search', 'search-index.ts')]: '',
    [`${BACKEND_NEXT}/${EXTENSIONS_DIR}/noentry/noentry-state.ts`]: '',
  }
  withFixture(dirty, (root) => expectHits('extension-gate', '脏夹具', check(root).violations, 7))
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
  process.exit(report('extension-gate', violations, { list: args.includes('--list'), scanned, rule: '扩展只 import 自己的兄弟、@onething/backend-next/extension、@onething/contract/*、npm 包;别的扩展只 import type 其入口;不碰 node:fs 与 node:child_process。' }))
}
