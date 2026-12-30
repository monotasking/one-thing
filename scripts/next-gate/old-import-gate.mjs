#!/usr/bin/env node

import {
  BACKEND_NEXT, CLIENT_NEXT, CLI_NEXT, CONTRACT, EXTENSION_SDK, expectHits, importSpecifiers, isMain, isTestPath, listSourceFiles, readSource, repoRoot, report,
  resolveRelative, withFixture,
} from './lib/next-structure.mjs'

const CONTRACT_ALLOWED_PACKAGES = new Set(['zod'])

const OLD_ROOTS = ['packages/backend', 'packages/shared', 'apps/cli', 'apps/desktop-react/src', 'apps/desktop-react/electron']
const NEW_WORLD = /^@onething\/(backend-next|contract|client-next|extension-sdk)(\/|$)/
const SHELL_NEXT_DIR = 'apps/desktop-react/src/data/next/'
const SHELL_NEXT_CLIENT_SUBPATHS = new Set(['@onething/client-next/client-next-client', '@onething/client-next/client-next-transport'])
const shellNextMayImport = (file, spec) => file.startsWith(SHELL_NEXT_DIR) && (spec.startsWith('@onething/contract/') || SHELL_NEXT_CLIENT_SUBPATHS.has(spec))
const WITHOUT_BACKEND = new Map([[CLI_NEXT, '新 CLI'], [CLIENT_NEXT, '客户端 SDK'], [EXTENSION_SDK, '扩展 SDK']])
const isOld = (spec, resolved) => spec === '@onething/backend' || spec.startsWith('@onething/backend/') || spec.startsWith('@shared/')
  || (resolved !== null && (resolved.startsWith('packages/backend/') || resolved.startsWith('packages/shared/')))

export function check(root = repoRoot) {
  const violations = []
  let scanned = 0
  for (const pkg of [BACKEND_NEXT, CONTRACT, CLIENT_NEXT, CLI_NEXT, EXTENSION_SDK]) {
    const files = listSourceFiles(root, pkg, { includeTests: true })
    scanned += files.length
    for (const file of files) {
      for (const { specifier, line } of importSpecifiers(readSource(root, file))) {
        const resolved = resolveRelative(file, specifier)
        if (isOld(specifier, resolved)) { violations.push({ file, line, message: `引了旧世界:${specifier}` }); continue }
        if (pkg === CONTRACT && !isTestPath(file)) {
          const ok = (resolved !== null && resolved.startsWith(`${CONTRACT}/`)) || specifier.startsWith('@onething/contract/') || CONTRACT_ALLOWED_PACKAGES.has(specifier)
          if (!ok) violations.push({ file, line, message: `契约包只引自己(加 ${[...CONTRACT_ALLOWED_PACKAGES].join(' / ')}):${specifier}` })
          continue
        }
        if (pkg === BACKEND_NEXT && (specifier === '@onething/backend-client' || specifier.startsWith('@onething/backend-client/'))) {
          violations.push({ file, line, message: `后端不引客户端 SDK:${specifier}` })
        }
        if (WITHOUT_BACKEND.has(pkg) && (resolved?.startsWith(`${BACKEND_NEXT}/`) || specifier === '@onething/backend-next' || specifier.startsWith('@onething/backend-next/'))) {
          violations.push({ file, line, message: `${WITHOUT_BACKEND.get(pkg)}不引后端包,只经契约:${specifier}` })
        }
      }
    }
  }
  for (const oldRoot of OLD_ROOTS) {
    const files = listSourceFiles(root, oldRoot, { includeTests: true })
    scanned += files.length
    for (const file of files) {
      for (const { specifier, line } of importSpecifiers(readSource(root, file))) {
        if (!NEW_WORLD.test(specifier) || shellNextMayImport(file, specifier)) continue
        violations.push({ file, line, message: `旧世界引了新世界:${specifier}` })
      }
    }
  }
  return { violations, scanned }
}

function selfTest() {
  const dirty = {
    [`${BACKEND_NEXT}/session/session-run.ts`]: "import { a } from '@onething/backend/session'\nimport { b } from '@shared/ipc/x'\nimport { c } from '../../shared/session/x.js'\nimport { d } from '@onething/backend-client'\n",
    [`${CONTRACT}/title.ts`]: "import fs from 'node:fs'\nimport { z } from 'zod'\nimport yaml from 'yaml'\nimport { s } from './shapes.js'\nimport { t } from '@onething/contract/shapes'\n",
    [`${CONTRACT}/__tests__/title.test.ts`]: "import fs from 'node:fs'\nimport { it } from 'vitest'\n",
    [`${CLI_NEXT}/src/cli-next-main.ts`]: "import { x } from '@onething/backend-next/session'\nimport { c } from '@onething/backend-client/contract-client'\n",
    [`${EXTENSION_SDK}/extension-sdk.ts`]: "import { x } from '@onething/backend-next/extension'\nimport { y } from '../backend-next/extension/extension.js'\nimport { z } from '@onething/contract/stages'\n",
    'packages/backend/session/session.ts': "import { n } from '@onething/contract/title'\n",
    'apps/desktop-react/src/data/chat-source.ts': "import { s } from '@onething/contract/session'\nimport { T } from '@onething/client-next/client-next-transport'\n",
    'apps/desktop-react/src/data/next/chat-machine-next.ts': "import { a } from '@onething/backend-next/session'\nimport { b } from '@onething/client-next'\nimport { c } from '@onething/client-next/client-next-discovery'\n",
  }
  withFixture(dirty, (root) => expectHits('old-import-gate', '脏夹具', check(root).violations, 15))
  const clean = {
    [`${BACKEND_NEXT}/session/session-run.ts`]: "import { s } from './session-steering.js'\nimport { c } from '@onething/contract/session'\nimport fs from 'node:fs'\n",
    [`${CONTRACT}/title.ts`]: "import { s } from './shapes.js'\n",
    [`${CLI_NEXT}/src/cli-next-main.ts`]: "import { c } from '@onething/backend-client/contract-client'\nimport { t } from '@onething/contract/session'\n",
    'apps/desktop-react/src/data/next/chat-machine-next.ts': "import { s } from '@onething/contract/session'\nimport { T } from '@onething/client-next/client-next-transport'\nimport { C } from '@onething/client-next/client-next-client'\n",
  }
  withFixture(clean, (root) => expectHits('old-import-gate', '干净夹具', check(root).violations, 0))
  console.log('[old-import-gate] self-test ok')
}

if (isMain(import.meta.url)) {
  const args = process.argv.slice(2)
  if (args.includes('--self-test')) { selfTest(); process.exit(0) }
  const { violations, scanned } = check()
  process.exit(report('old-import-gate', violations, { list: args.includes('--list'), scanned, rule: '新包零 import @onething/backend 与 @shared;契约包只引自己;新 CLI、客户端 SDK、扩展 SDK 不引后端包;旧世界不引新世界(唯一放行:旧壳的 apps/desktop-react/src/data/next/** 引 @onething/contract/* 与 client-next 的 client / transport 两个子路径)。' }))
}
