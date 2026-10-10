#!/usr/bin/env node
// name:gate(新包)—— 命名规范 N1–N4 搬到 `packages/backend-next` 与 `packages/contract`(规则正文:根 CLAUDE.md §4)。
//
//   N1 文件名在各自包内唯一(含 `.d.ts`);N3 没有 `index.ts`;N4 泛名(index / types / utils / helpers / service / manager /
//   runtime / registry / store / core / common / misc)不单独作文件名;N2 功能名打头,只判后端包:功能目录里是功能名、包根是
//   `backend`、`http-server/` 是 `http-server`、`extensions/<id>/` 是 `<id>`、名册是 `builtin-*`、集合目录的条目里另认条目名。
//   契约包不判 N2:那里一只扩展一份契约,文件名就是扩展 id(`title.ts`),没有「功能名打头」可言。
// 零基线、无豁免、无最低扫描数(新包从零长起);两个包的目录都必须存在。
//
// 用法:node scripts/next-gate/name-gate.mjs [--list | --self-test]
import fs from 'node:fs'
import path from 'node:path'
import {
  BACKEND_NEXT, CONTRACT, expectHits, fileNameOwners, fileNameStartsWithOwner, isMain, listSourceFiles, repoRoot, report, withFixture,
} from './lib/next-structure.mjs'

export const GENERIC_STEMS = new Set(['index', 'types', 'utils', 'helpers', 'service', 'manager', 'runtime', 'registry', 'store', 'core', 'common', 'misc'])
const stemOf = (name) => name.replace(/\.d\.ts$|\.tsx?$/, '')

export function check(root = repoRoot) {
  const violations = []
  let scanned = 0
  for (const pkg of [BACKEND_NEXT, CONTRACT]) {
    if (!fs.existsSync(path.join(root, pkg))) { violations.push({ file: pkg, message: '包目录不存在' }); continue }
    const files = listSourceFiles(root, pkg, { includeDts: true })
    scanned += files.length
    const byName = new Map()
    for (const file of files) {
      const name = path.basename(file)
      byName.set(name, [...(byName.get(name) ?? []), file])
      if (name === 'index.ts') violations.push({ file, message: 'N3 不用 index.ts:入口叫 <功能>.ts,扩展入口叫 <id>-extension.ts' })
      else if (GENERIC_STEMS.has(stemOf(name))) violations.push({ file, message: `N4 泛名「${stemOf(name)}」不单用,跟在功能名后面` })
      if (pkg === BACKEND_NEXT && !fileNameStartsWithOwner(file)) violations.push({ file, message: `N2 不以功能名打头(可用:${fileNameOwners(file).map((o) => `${o}-`).join(' / ')})` })
    }
    for (const [name, paths] of byName) {
      if (paths.length > 1) violations.push({ file: paths.join(', '), message: `N1 重复文件名「${name}」` })
    }
  }
  return { violations, scanned }
}

function selfTest() {
  const dirty = {
    [`${BACKEND_NEXT}/session/index.ts`]: '', // N3 + N2(index 不以 session 打头)
    [`${BACKEND_NEXT}/session/types.ts`]: '', // N4 + N2
    [`${BACKEND_NEXT}/toolkit/run.ts`]: '', // N2
    [`${BACKEND_NEXT}/session/session-run.ts`]: '',
    [`${BACKEND_NEXT}/http-server/session-run.ts`]: '', // N1 + N2
    [`${BACKEND_NEXT}/extensions/title/other.ts`]: '', // N2(该以 title- 打头)
    [`${CONTRACT}/index.ts`]: '', // N3(契约包不判 N2)
  }
  withFixture(dirty, (root) => expectHits('name-gate', '脏夹具', check(root).violations, 9))
  const clean = {
    [`${BACKEND_NEXT}/backend.ts`]: '',
    [`${BACKEND_NEXT}/session/session.ts`]: '',
    [`${BACKEND_NEXT}/session/session-run.ts`]: '',
    [`${BACKEND_NEXT}/http-server/http-server.ts`]: '',
    [`${BACKEND_NEXT}/extensions/builtin-extensions.ts`]: '',
    [`${BACKEND_NEXT}/extensions/title/title-extension.ts`]: '',
    [`${BACKEND_NEXT}/provider/vendors/deepseek/deepseek-provider.ts`]: '',
    [`${CONTRACT}/title.ts`]: '',
    [`${CONTRACT}/contract-define.ts`]: '',
  }
  withFixture(clean, (root) => expectHits('name-gate', '干净夹具', check(root).violations, 0))
  console.log('[name-gate] self-test ok')
}

if (isMain(import.meta.url)) {
  const args = process.argv.slice(2)
  if (args.includes('--self-test')) { selfTest(); process.exit(0) }
  const { violations, scanned } = check()
  process.exit(report('name-gate(next)', violations, { list: args.includes('--list'), scanned, rule: '<功能>-<做什么>.ts;入口 <功能>.ts;扩展入口 <id>-extension.ts;泛名不单用;包内文件名唯一。' }))
}
