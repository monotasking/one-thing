import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import ts from 'typescript'

export const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..')

export const BACKEND_NEXT = 'packages/backend-next'
export const CONTRACT = 'packages/contract'
export const CLI_NEXT = 'apps/cli-next'
export const CLIENT_NEXT = 'packages/client-next'
export const EXTENSION_SDK = 'packages/extension-sdk'

export const EXTENSIONS_DIR = 'extensions'

export const NON_FEATURE_DIRS = new Set(['__tests__', 'http-server', 'node_modules', EXTENSIONS_DIR])

export const ITEM_COLLECTION_DIRS = new Set()

export const PROCESS_ENTRY_PATTERN = /-(standalone-main|worker)\.ts$/

export const EXECUTOR_FILE_PATTERN = /(-executor\.ts|\/session\/session-local-loop\.ts)$/

export const byCodeUnit = (a, b) => (a < b ? -1 : a > b ? 1 : 0)
export const isTestPath = (relative) => /(^|\/)__tests__\//.test(relative) || /\.test\.[cm]?[jt]sx?$/.test(relative) || /__fixtures__|\/testing\//.test(relative)
export const toPosix = (p) => p.split(path.sep).join('/')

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

export function blankComments(source) {
  const scanner = ts.createScanner(ts.ScriptTarget.Latest,  false, ts.LanguageVariant.Standard, source)
  let out = ''
  for (let token = scanner.scan(); token !== ts.SyntaxKind.EndOfFileToken; token = scanner.scan()) {
    const text = scanner.getTokenText()
    out += token === ts.SyntaxKind.SingleLineCommentTrivia || token === ts.SyntaxKind.MultiLineCommentTrivia
      ? text.replace(/[^\n]/g, ' ')
      : text
  }
  return out
}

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

export function importSpecifiers(source) {
  const text = blankComments(source)
  const out = []
  const lineOf = (index) => text.slice(0, index).split('\n').length
  const staticRe = /^\s*(import|export)\s+(type\s+)?(?:[^'"\n;]*?\s+from\s+)?['"]([^'"\n]+)['"]/gm
  for (const match of text.matchAll(staticRe)) {

    if (match[1] === 'export' && !/\sfrom\s/.test(match[0])) continue
    out.push({ specifier: match[3], typeOnly: Boolean(match[2]), dynamic: false, line: lineOf(match.index) })
  }
  const dynamicRe = /\bimport\(\s*['"]([^'"\n]+)['"]\s*\)/g
  for (const match of text.matchAll(dynamicRe)) {
    out.push({ specifier: match[1], typeOnly: false, dynamic: true, line: lineOf(match.index) })
  }
  return out
}

export function resolveRelative(fromRelative, specifier) {
  if (!specifier.startsWith('.')) return null
  const joined = path.posix.normalize(path.posix.join(path.posix.dirname(fromRelative), specifier))
  if (joined.endsWith('.js')) return joined.slice(0, -3) + '.ts'
  if (/\.tsx?$/.test(joined)) return joined
  return `${joined}.ts`
}

export function featureOf(relative) {
  if (!relative.startsWith(`${BACKEND_NEXT}/`)) return null
  const rest = relative.slice(BACKEND_NEXT.length + 1)
  if (!rest.includes('/')) return null
  const first = rest.split('/')[0]
  return NON_FEATURE_DIRS.has(first) ? null : first
}

export function extensionOf(relative) {
  const match = new RegExp(`^${BACKEND_NEXT}/${EXTENSIONS_DIR}/([^/]+)/`).exec(relative)
  return match ? match[1] : null
}

export function listExtensionIds(root) {
  const dir = path.join(root, BACKEND_NEXT, EXTENSIONS_DIR)
  if (!fs.existsSync(dir)) return []
  return fs.readdirSync(dir, { withFileTypes: true }).filter((e) => e.isDirectory() && e.name !== 'node_modules').map((e) => e.name).sort(byCodeUnit)
}

export const featureEntryOf = (feature) => `${BACKEND_NEXT}/${feature}/${feature}.ts`
export const extensionEntryOf = (id) => `${BACKEND_NEXT}/${EXTENSIONS_DIR}/${id}/${id}-extension.ts`

export const BUILTIN_ROSTER = `${BACKEND_NEXT}/${EXTENSIONS_DIR}/builtin-extensions.ts`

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

export function expectHits(name, label, violations, expected) {
  if (violations.length !== expected) {
    throw new Error(`[${name}] self-test「${label}」期望 ${expected} 处命中,实际 ${violations.length}:\n${violations.map((v) => `  ${v.file}:${v.line ?? ''} ${v.message}`).join('\n')}`)
  }
}

export const isMain = (metaUrl) => Boolean(process.argv[1]) && path.resolve(process.argv[1]) === fileURLToPath(metaUrl)
