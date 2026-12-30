#!/usr/bin/env node

import { execFileSync } from 'node:child_process'
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { BASELINE as CORE_SIZE_BASELINE } from './core-size.mjs'
import { BACKEND_NEXT, BUILTIN_ROSTER, EXTENSIONS_DIR, repoRoot as root } from './lib/next-structure.mjs'
import { GATES } from './run-all.mjs'

const here = path.dirname(fileURLToPath(import.meta.url))
const keep = process.argv.includes('--keep')
const ID = 'drill-noop'
const EXT_DIR = `${BACKEND_NEXT}/${EXTENSIONS_DIR}/${ID}`
const FEATURE_MAP = '.agents/skills/feature/feature-map.md'
const ALLOWED_TOUCHES = new Set([BUILTIN_ROSTER, FEATURE_MAP])

function run(cmd, args, cwd, { allowFail = false } = {}) {
  try {
    return execFileSync(cmd, args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 64 * 1024 * 1024 })
  } catch (error) {
    if (allowFail) return { failed: true, output: `${error.stdout ?? ''}${error.stderr ?? ''}` }
    throw new Error(`${cmd} ${args.join(' ')} failed:\n${error.stdout ?? ''}${error.stderr ?? ''}`)
  }
}

function copyTemplates(from, to) {
  mkdirSync(to, { recursive: true })
  for (const entry of readdirSync(from)) {
    const source = path.join(from, entry)
    if (statSync(source).isDirectory()) copyTemplates(source, path.join(to, entry))
    else cpSync(source, path.join(to, entry.replace(/\.txt$/, '')))
  }
}

function linkNodeModules(worktree) {
  const source = path.join(root, 'node_modules')
  const target = path.join(worktree, 'node_modules')
  mkdirSync(target)
  for (const entry of readdirSync(source)) {
    if (entry === '@onething') continue
    symlinkSync(path.join(source, entry), path.join(target, entry))
  }
  mkdirSync(path.join(target, '@onething'))
  const own = { 'backend-next': 'packages/backend-next', contract: 'packages/contract' }
  for (const entry of readdirSync(path.join(source, '@onething'))) {
    const dest = own[entry] ? path.join(worktree, own[entry]) : path.join(source, '@onething', entry)
    symlinkSync(dest, path.join(target, '@onething', entry))
  }
}

function addToRoster(source) {
  const importLine = `import { drillNoopExtension } from './${ID}/${ID}-extension.js'`
  const imports = [...source.matchAll(/^import .*$/gm)]
  let out
  if (imports.length > 0) {
    const last = imports[imports.length - 1]
    const end = source.indexOf('\n', last.index)
    out = `${source.slice(0, end + 1)}${importLine}\n${source.slice(end + 1)}`
  } else {
    const anchor = source.search(/^export const BUILTIN_EXTENSIONS\b/m)
    if (anchor < 0) throw new Error('名册里找不到 BUILTIN_EXTENSIONS')
    out = `${source.slice(0, anchor)}${importLine}\n\n${source.slice(anchor)}`
  }
  const arr = /^export const BUILTIN_EXTENSIONS\b[^\n]*\[\s*$/m.exec(out)
  if (!arr) throw new Error('名册的数组开头不是 `export const BUILTIN_EXTENSIONS … = [` 一行,请同步本脚本')
  const end = out.indexOf('\n', arr.index)
  return `${out.slice(0, end + 1)}  drillNoopExtension,\n${out.slice(end + 1)}`
}

const NEW_WORLD_PATHS = ['packages/backend-next', 'packages/contract', 'packages/client-next', 'packages/extension-sdk', 'apps/cli-next', 'scripts/next-gate', 'apps/desktop-react/src', '.agents/skills/feature', 'tsconfig.next.json', 'package.json', CORE_SIZE_BASELINE]
function syncUncommitted(worktree) {
  const files = run('git', ['ls-files', '--others', '--modified', '--exclude-standard', '--', ...NEW_WORLD_PATHS], root).split('\n').filter(Boolean)
  const deleted = run('git', ['diff', '--name-only', '--diff-filter=D', 'HEAD', '--', ...NEW_WORLD_PATHS], root).split('\n').filter(Boolean)
  if (files.length === 0 && deleted.length === 0) return
  for (const file of files) {
    if (!existsSync(path.join(root, file))) continue
    mkdirSync(path.dirname(path.join(worktree, file)), { recursive: true })
    cpSync(path.join(root, file), path.join(worktree, file))
  }
  for (const file of deleted) rmSync(path.join(worktree, file), { force: true })
  run('git', ['add', '-A', '--', ...NEW_WORLD_PATHS.filter((p) => existsSync(path.join(worktree, p)))], worktree)
  run('git', ['-c', 'user.name=extension-drill', '-c', 'user.email=drill@local', 'commit', '-q', '--no-verify', '-m', 'extension-drill 基底:主检出里未提交的新世界改动'], worktree, { allowFail: true })
  console.log(`[extension-drill] 镜像了 ${files.length} 只未提交的文件(删了 ${deleted.length} 只)进 worktree 并打了基底提交`)
}

const worktree = mkdtempSync(path.join(tmpdir(), 'onething-extension-drill-'))
rmSync(worktree, { recursive: true, force: true })
const failures = []
try {
  run('git', ['worktree', 'add', '--detach', '--quiet', worktree, 'HEAD'], root)
  syncUncommitted(worktree)
  linkNodeModules(worktree)
  const at = (file) => path.join(worktree, file)
  if (existsSync(at(EXT_DIR))) throw new Error(`${EXT_DIR} 已经存在 —— 换一个演练用的 id`)
  copyTemplates(path.join(here, 'extension-drill', ID), at(EXT_DIR))
  writeFileSync(at(BUILTIN_ROSTER), addToRoster(readFileSync(at(BUILTIN_ROSTER), 'utf8')))
  run(process.execPath, ['scripts/next-gate/feature-map.mjs'], worktree)

  const changed = run('git', ['status', '--porcelain', '--untracked-files=all'], worktree).split('\n').filter(Boolean).map((l) => l.slice(3))
  const outside = changed.filter((f) => !f.startsWith(`${EXT_DIR}/`))
  console.log(`[extension-drill] 扩展目录里:${changed.filter((f) => f.startsWith(`${EXT_DIR}/`)).join(', ')}`)
  console.log(`[extension-drill] 扩展目录外:${outside.join(', ')}`)
  const extra = outside.filter((f) => !ALLOWED_TOUCHES.has(f))
  if (extra.length > 0) failures.push(`改到了允许之外的文件:${extra.join(', ')}`)
  const missing = [...ALLOWED_TOUCHES].filter((f) => !outside.includes(f))
  if (missing.length > 0) failures.push(`该动的文件没动到:${missing.join(', ')}`)

  const tsc = run('npx', ['tsc', '--noEmit', '-p', 'tsconfig.next.json'], worktree, { allowFail: true })
  const tscOut = typeof tsc === 'string' ? tsc : tsc.output
  if (tscOut.trim()) failures.push(`typecheck(next)不干净:\n${tscOut.split('\n').slice(0, 20).join('\n')}`)
  else console.log('[extension-drill] typecheck(next)零错')

  const gates = run(process.execPath, ['scripts/next-gate/run-all.mjs'], worktree, { allowFail: true })
  if (typeof gates === 'string') console.log(`[extension-drill] ${GATES.length} 道门全绿`)
  else failures.push(`结构门红:\n${gates.output.split('\n').filter(Boolean).slice(-15).join('\n')}`)
} finally {
  if (keep) console.log(`[extension-drill] --keep:worktree 留在 ${worktree}(用完 git worktree remove --force ${worktree})`)
  else if (existsSync(worktree)) {
    run('git', ['worktree', 'remove', '--force', worktree], root, { allowFail: true })
    rmSync(worktree, { recursive: true, force: true })
  }
}

if (failures.length > 0) {
  console.error('[extension-drill] failed:')
  for (const f of failures) console.error(`  ✗ ${f}`)
  process.exit(1)
}
console.log('[extension-drill] ok —— 加一只扩展 = 它自己的目录 + 名册一行(功能地图重生成)')
