// 新后端(`packages/backend-next`,重写线,交接 `docs/design/rewrite-handoff-2026-10.md`)结构门的共用件。
//
// 这里只放几样「门都要用」的东西:扫描文件、认出一只文件归谁(功能 / 扩展 / 包根 / HTTP 服务器)、
// 读出一只文件的 import 语句、把相对说明符解析成仓库相对路径、用 TypeScript 的扫描器把注释抹成空格
// (门判源码不判注释)。不建类型检查器:新包从第一天就按「只经入口、只写字面量阶段名」写,正则够用;
// 哪天不够用再升级口径,不先背一台 `ts.Program`。
//
// 使用者:`scripts/next-gate/*.mjs`(core / stage / name / entry / extension / old-import / assembly 七道门与
// `extension-drill`)。每道门都导出 `check(root)` 并带 `--self-test`:在临时目录里摆一份会红的夹具与一份干净的
// 夹具,证明门真会红、真会绿 —— 新包起步时没有代码,门的正确性只能靠自检。
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import ts from 'typescript'

export const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..')

/** 新后端包、契约包、新 CLI(S0-4 才有)的仓库相对路径。 */
export const BACKEND_NEXT = 'packages/backend-next'
export const CONTRACT = 'packages/contract'
export const CLI_NEXT = 'apps/cli-next'
/** 内置扩展住这里(包根下的一个目录);它不是功能目录,`core:gate` 以它为界。 */
export const EXTENSIONS_DIR = 'extensions'
/** 包根下不是功能的目录。其余每个目录都是一个核心功能(`session` / `toolkit` / `extension` ……)。 */
export const NON_FEATURE_DIRS = new Set(['__tests__', 'http-server', 'node_modules', EXTENSIONS_DIR])
/** 集合目录:每个子目录是同一类东西里的一个条目,条目里的文件以条目名打头。相对包根。新后端里服务商是扩展(`extensions/<id>/`),核心今天没有集合目录。 */
export const ITEM_COLLECTION_DIRS = new Set()
/** 进程入口的形状:被构建配方当作独立进程起的文件,不许被任何文件 import。 */
export const PROCESS_ENTRY_PATTERN = /-standalone-main\.ts$/
/** 执行体文件的形状(v3 §3.6b):函数体里零阶段调用。`session/session-local-loop.ts` 是核心自带的那只。 */
export const EXECUTOR_FILE_PATTERN = /(-executor\.ts|\/session\/session-local-loop\.ts)$/

export const byCodeUnit = (a, b) => (a < b ? -1 : a > b ? 1 : 0)
export const isTestPath = (relative) => /(^|\/)__tests__\//.test(relative) || /\.test\.[cm]?[jt]sx?$/.test(relative) || /__fixtures__|\/testing\//.test(relative)
export const toPosix = (p) => p.split(path.sep).join('/')

/**
 * 列出某棵树下的 `.ts` / `.tsx` 文件(仓库相对、正斜杠、排序)。缺省不含测试、不含 `.d.ts`。
 * 树不存在时返回空数组 —— 门自己决定「空」算什么(S0 起步时契约包与新 CLI 还没有文件)。
 */
export function listSourceFiles(root, relativeRoot, { includeTests = false, includeDts = false } = {}) {
  const base = path.join(root, relativeRoot)
  if (!fs.existsSync(base)) return []
  const out = []
  const walk = (dir) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      if (entry.name === 'node_modules' || entry.name.startsWith('.') || entry.name === 'dist') continue
      const absolute = path.join(dir, entry.name)
      if (entry.isDirectory()) { walk(absolute); continue }
      if (!/\.tsx?$/.test(entry.name)) continue
      if (!includeDts && entry.name.endsWith('.d.ts')) continue
      const relative = toPosix(path.relative(root, absolute))
      if (!includeTests && isTestPath(relative)) continue
      out.push(relative)
    }
  }
  walk(base)
  return out.sort(byCodeUnit)
}

export const readSource = (root, relative) => fs.readFileSync(path.join(root, relative), 'utf8')

/** 把注释抹成同样长度的空格(换行保留),行号不变;门只判源码。 */
export function blankComments(source) {
  const scanner = ts.createScanner(ts.ScriptTarget.Latest, /* skipTrivia */ false, ts.LanguageVariant.Standard, source)
  let out = ''
  for (let token = scanner.scan(); token !== ts.SyntaxKind.EndOfFileToken; token = scanner.scan()) {
    const text = scanner.getTokenText()
    out += token === ts.SyntaxKind.SingleLineCommentTrivia || token === ts.SyntaxKind.MultiLineCommentTrivia
      ? text.replace(/[^\n]/g, ' ')
      : text
  }
  return out
}

/** 源码里全部字符串字面量的文本(`'x'` / `"x"` / 无插值的模板),注释里的不算。 */
export function stringLiterals(source) {
  const scanner = ts.createScanner(ts.ScriptTarget.Latest, true, ts.LanguageVariant.Standard, source)
  const out = []
  for (let token = scanner.scan(); token !== ts.SyntaxKind.EndOfFileToken; token = scanner.scan()) {
    if (token === ts.SyntaxKind.StringLiteral || token === ts.SyntaxKind.NoSubstitutionTemplateLiteral) {
      out.push({ text: scanner.getTokenValue(), line: source.slice(0, scanner.getTokenStart()).split('\n').length })
    }
  }
  return out
}

/**
 * 一只文件的全部 import:顶层 `import … from` / `import '…'` / `export … from`,以及动态 `import('…')`。
 * `typeOnly` = `import type` / `export type … from`(编译后擦掉,边界门按各自规矩决定算不算)。
 */
export function importSpecifiers(source) {
  const text = blankComments(source)
  const out = []
  const lineOf = (index) => text.slice(0, index).split('\n').length
  const staticRe = /^\s*(import|export)\s+(type\s+)?(?:[^'"\n;]*?\s+from\s+)?['"]([^'"\n]+)['"]/gm
  for (const match of text.matchAll(staticRe)) {
    // `export const x = …` 之类不带 from 的 export 不是 re-export:正则要求 export 后面要么有 from,要么直接是字面量(只有 import 才这样)
    if (match[1] === 'export' && !/\sfrom\s/.test(match[0])) continue
    out.push({ specifier: match[3], typeOnly: Boolean(match[2]), dynamic: false, line: lineOf(match.index) })
  }
  const dynamicRe = /\bimport\(\s*['"]([^'"\n]+)['"]\s*\)/g
  for (const match of text.matchAll(dynamicRe)) {
    out.push({ specifier: match[1], typeOnly: false, dynamic: true, line: lineOf(match.index) })
  }
  return out
}

/** 相对说明符 → 仓库相对路径(`.js` 改 `.ts`,补扩展名;目录不补 `index.ts`,新包没有 index)。不是相对说明符时返回 null。 */
export function resolveRelative(fromRelative, specifier) {
  if (!specifier.startsWith('.')) return null
  const joined = path.posix.normalize(path.posix.join(path.posix.dirname(fromRelative), specifier))
  if (joined.endsWith('.js')) return joined.slice(0, -3) + '.ts'
  if (/\.tsx?$/.test(joined)) return joined
  return `${joined}.ts`
}

/** `packages/backend-next/<功能>/…` → 功能名;包根散文件、非功能目录(含 extensions)→ null。 */
export function featureOf(relative) {
  if (!relative.startsWith(`${BACKEND_NEXT}/`)) return null
  const rest = relative.slice(BACKEND_NEXT.length + 1)
  if (!rest.includes('/')) return null
  const first = rest.split('/')[0]
  return NON_FEATURE_DIRS.has(first) ? null : first
}

/** `packages/backend-next/extensions/<id>/…` → 扩展 id;名册文件(直接住在 extensions/ 下)与别处 → null。 */
export function extensionOf(relative) {
  const match = new RegExp(`^${BACKEND_NEXT}/${EXTENSIONS_DIR}/([^/]+)/`).exec(relative)
  return match ? match[1] : null
}

/** 已登记的内置扩展 id = `extensions/` 下的子目录名。核心里不许出现这些字面量(`core:gate`)。 */
export function listExtensionIds(root) {
  const dir = path.join(root, BACKEND_NEXT, EXTENSIONS_DIR)
  if (!fs.existsSync(dir)) return []
  return fs.readdirSync(dir, { withFileTypes: true }).filter((e) => e.isDirectory() && e.name !== 'node_modules').map((e) => e.name).sort(byCodeUnit)
}

export const featureEntryOf = (feature) => `${BACKEND_NEXT}/${feature}/${feature}.ts`
export const extensionEntryOf = (id) => `${BACKEND_NEXT}/${EXTENSIONS_DIR}/${id}/${id}-extension.ts`
/** 内置扩展名册(一行一只;`extension:drill` 往里插一行)。 */
export const BUILTIN_ROSTER = `${BACKEND_NEXT}/${EXTENSIONS_DIR}/builtin-extensions.ts`

/**
 * 命名规范 N2「谁的文件以谁打头」:功能目录(含子目录)里 = 功能名;包根散文件 = `backend`;`http-server/` 里 =
 * `http-server`;`extensions/<id>/` 里 = `<id>`;直接住在 `extensions/` 下的只有名册,打头词 `builtin`;
 * 集合目录的条目里另外认条目名。
 */
export function fileNameOwners(relative) {
  const rest = relative.startsWith(`${BACKEND_NEXT}/`) ? relative.slice(BACKEND_NEXT.length + 1) : relative
  const dirs = rest.split('/').slice(0, -1)
  if (dirs.length === 0) return ['backend']
  if (dirs[0] === EXTENSIONS_DIR) return dirs.length === 1 ? ['builtin'] : [dirs[1]]
  const owners = [dirs[0]]
  for (let i = 1; i < dirs.length; i++) {
    if (ITEM_COLLECTION_DIRS.has(dirs.slice(0, i).join('/'))) owners.push(dirs[i])
  }
  return owners
}

export function fileNameStartsWithOwner(relative) {
  const stem = path.basename(relative).replace(/\.d\.ts$|\.tsx?$/, '')
  return fileNameOwners(relative).some((owner) => stem === owner || stem.startsWith(`${owner}-`))
}

/** 门的统一出口:`--list` 打全表,否则红就 exit 1。`violations` 是 `{ file, line?, message }`。 */
export function report(name, violations, { list = false, scanned = 0, rule = '' } = {}) {
  if (list) {
    console.log(`[${name}] ${violations.length} 处命中,扫描 ${scanned} 只文件`)
    for (const v of violations) console.log(`  ${v.file}${v.line ? `:${v.line}` : ''}\t${v.message}`)
    return 0
  }
  if (violations.length > 0) {
    console.error(`[${name}] failed: ${violations.length} 处命中 —— 零基线硬闸,任何一处都红:`)
    for (const v of violations) console.error(`  ${v.file}${v.line ? `:${v.line}` : ''}\t${v.message}`)
    if (rule) console.error(`  规矩:${rule}`)
    return 1
  }
  console.log(`[${name}] ok — 0 violations; ${scanned} file(s) scanned`)
  return 0
}

/** 自检夹具:在临时目录里按 `{ 相对路径: 内容 }` 摆文件,跑 `fn(tempRoot)`,用完删。 */
export function withFixture(files, fn) {
  const dir = fs.mkdtempSync(path.join(fs.realpathSync(path.join(repoRoot, 'node_modules', '.cache')), 'next-gate-'))
  try {
    for (const [relative, content] of Object.entries(files)) {
      const absolute = path.join(dir, relative)
      fs.mkdirSync(path.dirname(absolute), { recursive: true })
      fs.writeFileSync(absolute, content)
    }
    return fn(dir)
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
}

/** 自检的断言:命中数不对就抛,带门名与期望。 */
export function expectHits(name, label, violations, expected) {
  if (violations.length !== expected) {
    throw new Error(`[${name}] self-test「${label}」期望 ${expected} 处命中,实际 ${violations.length}:\n${violations.map((v) => `  ${v.file}:${v.line ?? ''} ${v.message}`).join('\n')}`)
  }
}

export const isMain = (metaUrl) => Boolean(process.argv[1]) && path.resolve(process.argv[1]) === fileURLToPath(metaUrl)
