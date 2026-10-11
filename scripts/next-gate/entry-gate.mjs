#!/usr/bin/env node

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
      "import { a } from '../toolkit/toolkit-runner.js'",
      "import { b } from './session.js'",
      "import { c } from '../../shared/x.js'",
      "import { d } from '@onething/backend-next/toolkit/toolkit-runner'",
      "import { e } from '@onething/backend-next/nothing'",
      "import { f } from '@onething/backend-next/session'",
      "import { g } from './session-steering.js'",
    ].join('\n'),
    [`${BACKEND_NEXT}/backend.ts`]: "import { h } from './session/session-run.js'\nimport { i } from './backend-standalone-main.js'\nimport { j } from './session/session.js'\n",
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
