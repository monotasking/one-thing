#!/usr/bin/env node
// old-import:gate —— 新世界零 import 旧世界(交接 §13 第 6 / 7 条;排期 S0-0)。
//
// 扫 `packages/backend-next`、`packages/contract`、`apps/cli-next` 下**全部** `.ts`(含测试),每条 import 判:
//   ① 三处都不许引旧后端与旧契约:`@onething/backend[/…]`、`@shared/…`,以及相对路径解析进 `packages/backend/`、`packages/shared/`;
//   ② 契约包只引自己(与今天 `packages/shared` 同一条规矩):`packages/contract` 里只许相对路径(仍在包内)或 `@onething/contract/*`,
//      不许 `node:*`、不许 npm 包、不许 `@onething/backend-next`;
//   ③ 后端包与契约包不引 `@onething/backend-client`(那是客户端的);
//   ④ 新 CLI 不引 `@onething/backend-next`:它只经客户端 SDK 与契约说话,不走进程内捷径。
// 旧世界也不许引新世界(别的会话在改旧后端;S4 之前两边互不认识):⑤ `packages/backend`、`packages/shared`、`apps/cli`、
// `apps/desktop-react/src|electron` 里零 `@onething/backend-next` / `@onething/contract` —— 只扫说明符,不解析相对路径。
//
// 用法:node scripts/next-gate/old-import-gate.mjs [--list | --self-test]
import {
  BACKEND_NEXT, CLI_NEXT, CONTRACT, expectHits, importSpecifiers, isMain, listSourceFiles, readSource, repoRoot, report,
  resolveRelative, withFixture,
} from './lib/next-structure.mjs'

const OLD_ROOTS = ['packages/backend', 'packages/shared', 'apps/cli', 'apps/desktop-react/src', 'apps/desktop-react/electron']
const isOld = (spec, resolved) => spec === '@onething/backend' || spec.startsWith('@onething/backend/') || spec.startsWith('@shared/')
  || (resolved !== null && (resolved.startsWith('packages/backend/') || resolved.startsWith('packages/shared/')))

export function check(root = repoRoot) {
  const violations = []
  let scanned = 0
  for (const pkg of [BACKEND_NEXT, CONTRACT, CLI_NEXT]) {
    const files = listSourceFiles(root, pkg, { includeTests: true })
    scanned += files.length
    for (const file of files) {
      for (const { specifier, line } of importSpecifiers(readSource(root, file))) {
        const resolved = resolveRelative(file, specifier)
        if (isOld(specifier, resolved)) { violations.push({ file, line, message: `引了旧世界:${specifier}` }); continue }
        if (pkg === CONTRACT) {
          const ok = (resolved !== null && resolved.startsWith(`${CONTRACT}/`)) || specifier.startsWith('@onething/contract/')
          if (!ok) violations.push({ file, line, message: `契约包只引自己:${specifier}` })
          continue
        }
        if (pkg === BACKEND_NEXT && (specifier === '@onething/backend-client' || specifier.startsWith('@onething/backend-client/'))) {
          violations.push({ file, line, message: `后端不引客户端 SDK:${specifier}` })
        }
        if (pkg === CLI_NEXT && (specifier === '@onething/backend-next' || specifier.startsWith('@onething/backend-next/'))) {
          violations.push({ file, line, message: `新 CLI 不引后端包,只经 SDK 与契约:${specifier}` })
        }
      }
    }
  }
  for (const oldRoot of OLD_ROOTS) {
    const files = listSourceFiles(root, oldRoot, { includeTests: true })
    scanned += files.length
    for (const file of files) {
      for (const { specifier, line } of importSpecifiers(readSource(root, file))) {
        if (/^@onething\/(backend-next|contract)(\/|$)/.test(specifier)) violations.push({ file, line, message: `旧世界引了新世界:${specifier}` })
      }
    }
  }
  return { violations, scanned }
}

function selfTest() {
  const dirty = {
    [`${BACKEND_NEXT}/session/session-run.ts`]: "import { a } from '@onething/backend/session'\nimport { b } from '@shared/ipc/x'\nimport { c } from '../../shared/session/x.js'\nimport { d } from '@onething/backend-client'\n",
    [`${CONTRACT}/title.ts`]: "import fs from 'node:fs'\nimport { z } from 'zod'\nimport { s } from './shapes.js'\nimport { t } from '@onething/contract/shapes'\n",
    [`${CLI_NEXT}/src/cli-next-main.ts`]: "import { x } from '@onething/backend-next/session'\nimport { c } from '@onething/backend-client/contract-client'\n",
    'packages/backend/session/session.ts': "import { n } from '@onething/contract/title'\n",
  }
  withFixture(dirty, (root) => expectHits('old-import-gate', '脏夹具', check(root).violations, 8))
  const clean = {
    [`${BACKEND_NEXT}/session/session-run.ts`]: "import { s } from './session-steering.js'\nimport { c } from '@onething/contract/session'\nimport fs from 'node:fs'\n",
    [`${CONTRACT}/title.ts`]: "import { s } from './shapes.js'\n",
    [`${CLI_NEXT}/src/cli-next-main.ts`]: "import { c } from '@onething/backend-client/contract-client'\nimport { t } from '@onething/contract/session'\n",
  }
  withFixture(clean, (root) => expectHits('old-import-gate', '干净夹具', check(root).violations, 0))
  console.log('[old-import-gate] self-test ok')
}

if (isMain(import.meta.url)) {
  const args = process.argv.slice(2)
  if (args.includes('--self-test')) { selfTest(); process.exit(0) }
  const { violations, scanned } = check()
  process.exit(report('old-import-gate', violations, { list: args.includes('--list'), scanned, rule: '新包零 import @onething/backend 与 @shared;契约包只引自己;新 CLI 不引后端包;旧世界不引新世界。' }))
}
