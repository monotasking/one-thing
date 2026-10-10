#!/usr/bin/env node
// extension:drill —— 陌生扩展演练(v3 §4.2 ①;交接 §5 第 8 条、排期 S0-0)。
//
// 在当前 HEAD 上开一个临时 git worktree,放进一只虚构扩展 `extensions/drill-noop/`(模板
// `scripts/next-gate/extension-drill/drill-noop/*.txt`),在名册 `extensions/builtin-extensions.ts` 加一行,然后断言:
//   1. 动到的文件**恰好**是扩展目录与名册 —— 多一只就是骨架没抽到位;
//   2. `tsc -p tsconfig.next.json` 零错;
//   3. 七道结构门(`scripts/next-gate/run-all.mjs`)全绿。
// 今天的 feature:drill 多断言层次表、exports 键与功能地图;新后端里扩展不进层次表、不开 exports 键、功能地图等 S1 再立,所以
// 允许动的文件只有名册一只。
//
// 用法:node scripts/next-gate/extension-drill.mjs [--keep]
import { execFileSync } from 'node:child_process'
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { BACKEND_NEXT, BUILTIN_ROSTER, EXTENSIONS_DIR, repoRoot as root } from './lib/next-structure.mjs'

const here = path.dirname(fileURLToPath(import.meta.url))
const keep = process.argv.includes('--keep')
const ID = 'drill-noop'
const EXT_DIR = `${BACKEND_NEXT}/${EXTENSIONS_DIR}/${ID}`
const ALLOWED_TOUCHES = new Set([BUILTIN_ROSTER])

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

/** worktree 用主检出的 node_modules;`@onething/*` 里属于新世界的两个包指回 worktree 自己的目录。 */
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

/** 名册加一行:import 放在最后一条 import 之后(没有就放文件头注释之后),条目放在数组开头。 */
function addToRoster(source) {
  const importLine = `import { drillNoopExtension } from './${ID}/${ID}-extension.js'`
  const imports = [...source.matchAll(/^import .*$/gm)]
  let out
  if (imports.length > 0) {
    const last = imports[imports.length - 1]
    const end = source.indexOf('\n', last.index)
    out = `${source.slice(0, end + 1)}${importLine}\n${source.slice(end + 1)}`
  } else {
    const anchor = source.indexOf('\nexport const BUILTIN_EXTENSIONS')
    if (anchor < 0) throw new Error('名册里找不到 BUILTIN_EXTENSIONS')
    out = `${source.slice(0, anchor + 1)}${importLine}\n\n${source.slice(anchor + 1)}`
  }
  const arr = /^export const BUILTIN_EXTENSIONS\b[^\n]*\[\s*$/m.exec(out)
  if (!arr) throw new Error('名册的数组开头不是 `export const BUILTIN_EXTENSIONS … = [` 一行,请同步本脚本')
  const end = out.indexOf('\n', arr.index)
  return `${out.slice(0, end + 1)}  drillNoopExtension,\n${out.slice(end + 1)}`
}

/**
 * 主检出里新世界路径下**未提交**的改动(新增 / 修改)镜像进 worktree,并在 worktree 里打一个基底提交(detached HEAD,
 * 不碰主分支与主索引),这样演练在「写完还没提交」时也能跑,`git status` 的差异仍只是演练自己放进去的东西。
 */
const NEW_WORLD_PATHS = ['packages/backend-next', 'packages/contract', 'apps/cli-next', 'scripts/next-gate', 'tsconfig.next.json', 'package.json']
function syncUncommitted(worktree) {
  const files = run('git', ['ls-files', '--others', '--modified', '--exclude-standard', '--', ...NEW_WORLD_PATHS], root).split('\n').filter(Boolean)
  if (files.length === 0) return
  for (const file of files) {
    if (!existsSync(path.join(root, file))) continue
    mkdirSync(path.dirname(path.join(worktree, file)), { recursive: true })
    cpSync(path.join(root, file), path.join(worktree, file))
  }
  run('git', ['add', '-A', '--', ...NEW_WORLD_PATHS.filter((p) => existsSync(path.join(worktree, p)))], worktree)
  run('git', ['-c', 'user.name=extension-drill', '-c', 'user.email=drill@local', 'commit', '-q', '--no-verify', '-m', 'extension-drill 基底:主检出里未提交的新世界改动'], worktree, { allowFail: true })
  console.log(`[extension-drill] 镜像了 ${files.length} 只未提交的文件进 worktree 并打了基底提交`)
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
  if (typeof gates === 'string') console.log('[extension-drill] 七道门全绿')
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
console.log('[extension-drill] ok —— 加一只扩展 = 它自己的目录 + 名册一行')
