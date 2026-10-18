#!/usr/bin/env node

import fs from 'node:fs'
import path from 'node:path'
import ts from 'typescript'
import {
  BACKEND_NEXT, CONTRACT, EXTENSIONS_DIR, byCodeUnit, featureEntryOf, isMain, listExtensionIds, listSourceFiles, readSource, repoRoot,
  toPosix, withFixture,
} from './lib/next-structure.mjs'

export const BASELINE = 'docs/audit/core-size-baseline-2026-10.json'
export const UNIT_LINES_FACTOR = 1.2
export const TOTAL_LINES_FACTOR = 1.1
const NOT_CORE_DIRS = new Set([EXTENSIONS_DIR, '__tests__', '__fixtures__', 'node_modules', 'dist'])
const SEALED = 'S2-d 之后核心封板,新能力进 extensions/,要加核心功能先回排期改表'
const ROOT_UNIT = '包根文件'
const CONTRACT_UNIT = '契约包(核心契约)'

export function coreDirs(root) {
  const base = path.join(root, BACKEND_NEXT)
  if (!fs.existsSync(base)) return []
  return fs.readdirSync(base, { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && !entry.name.startsWith('.') && !NOT_CORE_DIRS.has(entry.name))
    .map((entry) => entry.name)
    .sort(byCodeUnit)
}

const nonBlankLines = (root, files) => files.reduce((sum, file) => sum + readSource(root, file).split('\n').filter((line) => line.trim() !== '').length, 0)

function exportedClasses(root, entries) {
  const options = {
    noEmit: true, noLib: true, types: [], skipLibCheck: true,
    target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext, moduleResolution: ts.ModuleResolutionKind.Bundler,
  }
  const host = ts.createCompilerHost(options, true)
  const inScope = (file) => {
    const relative = toPosix(path.relative(root, file))
    return !relative.startsWith('../') && !path.isAbsolute(relative) && !relative.split('/').includes('node_modules')
  }
  const getSourceFile = host.getSourceFile.bind(host)
  host.getSourceFile = (file, ...rest) => (inScope(file) ? getSourceFile(file, ...rest) : undefined)
  const program = ts.createProgram({ rootNames: entries.map((entry) => path.join(root, entry)), options, host })
  const checker = program.getTypeChecker()
  const isClass = (symbol) => {
    const target = symbol.flags & ts.SymbolFlags.Alias ? checker.getAliasedSymbol(symbol) : symbol
    return (target.flags & ts.SymbolFlags.Class) !== 0
  }
  const out = new Map()
  for (const entry of entries) {
    const source = program.getSourceFile(path.join(root, entry))
    const moduleSymbol = source ? checker.getSymbolAtLocation(source) : undefined
    const names = moduleSymbol ? checker.getExportsOfModule(moduleSymbol).filter(isClass).map((symbol) => symbol.name) : []
    out.set(entry, [...new Set(names)].sort(byCodeUnit))
  }
  return out
}

export function measure(root = repoRoot) {
  const extensionIds = new Set(listExtensionIds(root))
  const dirs = coreDirs(root)
  const entries = dirs.map(featureEntryOf).filter((entry) => fs.existsSync(path.join(root, entry)))
  const classes = exportedClasses(root, entries)
  const features = {}
  for (const dir of dirs) {
    features[dir] = {
      lines: nonBlankLines(root, listSourceFiles(root, `${BACKEND_NEXT}/${dir}`)),
      classes: classes.get(featureEntryOf(dir)) ?? [],
    }
  }
  const rootFiles = listSourceFiles(root, BACKEND_NEXT).filter((file) => !file.slice(BACKEND_NEXT.length + 1).includes('/'))
  const contractFiles = listSourceFiles(root, CONTRACT).filter((file) => !extensionIds.has(path.basename(file).replace(/\.tsx?$/, '')))
  const size = { features, rootLines: nonBlankLines(root, rootFiles), contractLines: nonBlankLines(root, contractFiles) }
  return { ...size, totalLines: totalOf(size) }
}

const totalOf = (size) => Object.values(size.features).reduce((sum, feature) => sum + feature.lines, 0) + size.rootLines + size.contractLines

const percent = (now, before) => (before === 0 ? '∞' : `${Math.round(((now - before) / before) * 1000) / 10}%`)

export function judge(current, baseline) {
  const violations = []
  const slack = []
  const unitLines = (unit, now, before) => {
    if (now > before * UNIT_LINES_FACTOR) {
      const limit = Math.floor(before * UNIT_LINES_FACTOR)
      violations.push(`${unit} ${now} 行,超过基线 ${before} 行的 ${UNIT_LINES_FACTOR} 倍(上限 ${limit} 行,超了 ${now - limit} 行,比基线涨 ${percent(now, before)})`)
    } else if (now < before) slack.push(`${unit} ${before} → ${now} 行`)
  }
  for (const [dir, now] of Object.entries(current.features)) {
    const before = baseline.features[dir]
    if (!before) { violations.push(`核心多了一个功能目录 ${dir}:${SEALED}`); continue }
    const added = now.classes.filter((name) => !before.classes.includes(name))
    if (added.length > 0) violations.push(`${dir} 的入口多导出了 class ${added.join('、')}:${SEALED}`)
    const removed = before.classes.filter((name) => !now.classes.includes(name))
    if (removed.length > 0) slack.push(`${dir} 少了 class ${removed.join('、')}`)
    unitLines(dir, now.lines, before.lines)
  }
  for (const dir of Object.keys(baseline.features)) {
    if (!current.features[dir]) slack.push(`功能目录 ${dir} 不在了`)
  }
  unitLines(ROOT_UNIT, current.rootLines, baseline.rootLines)
  unitLines(CONTRACT_UNIT, current.contractLines, baseline.contractLines)
  const before = totalOf(baseline)
  const now = totalOf(current)
  if (now > before * TOTAL_LINES_FACTOR) {
    const limit = Math.floor(before * TOTAL_LINES_FACTOR)
    violations.push(`核心总行数 ${now},超过基线 ${before} 的 ${TOTAL_LINES_FACTOR} 倍(上限 ${limit},超了 ${now - limit} 行,比基线涨 ${percent(now, before)})`)
  } else if (now < before) slack.push(`核心总行数 ${before} → ${now}`)
  return { violations, slack }
}

const classCount = (size) => new Set(Object.values(size.features).flatMap((feature) => feature.classes)).size

function readBaseline(root) {
  const file = path.join(root, BASELINE)
  return fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : null
}

function writeBaseline(root, size) {
  const file = path.join(root, BASELINE)
  fs.mkdirSync(path.dirname(file), { recursive: true })
  fs.writeFileSync(file, `${JSON.stringify(size, null, 2)}\n`)
}

function list(current, baseline) {
  console.log(`[core-size] ${Object.keys(current.features).length} 个核心目录、${classCount(current)} 只 class(去重)、核心 ${current.totalLines} 行${baseline ? `(基线 ${totalOf(baseline)})` : '(没有基线)'}`)
  const row = (unit, now, before, classes) => console.log(`  ${unit}\t${now} 行${before === undefined ? '' : ` / 基线 ${before}`}${classes ? `\t${classes.length} 只 class:${classes.join('、') || '—'}` : ''}`)
  for (const [dir, feature] of Object.entries(current.features)) row(dir, feature.lines, baseline?.features[dir]?.lines, feature.classes)
  row(ROOT_UNIT, current.rootLines, baseline?.rootLines)
  row(CONTRACT_UNIT, current.contractLines, baseline?.contractLines)
}

function fixtureFiles({ alphaFiller = 16, betaFiller = 36, rootFiller = 20, contractFiller = 20, extraClass = false, dropLocalClass = false, newDir = false } = {}) {
  const filler = (prefix, n) => Array.from({ length: n }, (_, i) => `export const ${prefix}${i} = ${i}`).join('\n')
  const files = {
    [`${BACKEND_NEXT}/alpha/alpha.ts`]: [
      "export { Alpha } from './alpha-thing.js'",
      "export type { AlphaShape } from './alpha-thing.js'",
      extraClass ? "export { AlphaExtra } from './alpha-thing.js'" : 'export const alphaValue = 1',
      dropLocalClass ? 'export function alphaFn() { return 1 }' : 'export class AlphaLocal {}',
      '',
    ].join('\n'),
    [`${BACKEND_NEXT}/alpha/alpha-thing.ts`]: `export class Alpha {}\n\nexport interface AlphaShape { a: number }\nexport class AlphaExtra {}\n${filler('alpha', alphaFiller - 3)}\n`,
    [`${BACKEND_NEXT}/alpha/__tests__/alpha.test.ts`]: `${filler('t', 50)}\n`,
    [`${BACKEND_NEXT}/beta/beta.ts`]: "import { Beta } from './beta-impl.js'\nexport { Beta }\nexport { BetaAgain as BetaRenamed } from './beta-relay.js'\n",
    [`${BACKEND_NEXT}/beta/beta-relay.ts`]: "export { BetaAgain } from './beta-impl.js'\n",
    [`${BACKEND_NEXT}/beta/beta-impl.ts`]: `export class Beta {}\nexport abstract class BetaAgain extends Beta {}\n${filler('beta', betaFiller - 6)}\n`,
    [`${BACKEND_NEXT}/backend.ts`]: `${filler('root', rootFiller)}\n`,
    [`${BACKEND_NEXT}/${EXTENSIONS_DIR}/foo/foo-extension.ts`]: `export class FooExtension {}\n${filler('foo', 200)}\n`,
    [`${BACKEND_NEXT}/${EXTENSIONS_DIR}/builtin-extensions.ts`]: "export { FooExtension } from './foo/foo-extension.js'\n",
    [`${BACKEND_NEXT}/__tests__/backend.test.ts`]: `${filler('t', 50)}\n`,
    [`${CONTRACT}/core.ts`]: `${filler('contract', contractFiller)}\n`,
    [`${CONTRACT}/foo.ts`]: `${filler('fooContract', 200)}\n`,
    [`${CONTRACT}/__tests__/core.test.ts`]: `${filler('t', 50)}\n`,
  }
  if (newDir) files[`${BACKEND_NEXT}/gamma/gamma.ts`] = 'export class Gamma {}\n'
  return files
}

function expect(label, actual, expected) {
  if (JSON.stringify(actual) !== JSON.stringify(expected)) {
    throw new Error(`[core-size] self-test「${label}」期望 ${JSON.stringify(expected)},实际 ${JSON.stringify(actual)}`)
  }
}

function selfTest() {
  const baseline = withFixture(fixtureFiles(), measure)
  expect('量出的形状', baseline, {
    features: { alpha: { lines: 20, classes: ['Alpha', 'AlphaLocal'] }, beta: { lines: 36, classes: ['Beta', 'BetaRenamed'] } },
    rootLines: 20, contractLines: 20, totalLines: 96,
  })
  const judged = (label, options, violations, slack) => {
    const result = judge(withFixture(fixtureFiles(options), measure), baseline)
    expect(`${label}:红的条数`, result.violations.length, violations)
    expect(`${label}:可收紧的条数`, result.slack.length, slack)
  }
  judged('与基线相同', {}, 0, 0)
  judged('多导出一只 class', { extraClass: true }, 1, 0)
  judged('多一个功能目录', { newDir: true }, 1, 0)
  judged('一个功能超 1.2 倍', { alphaFiller: 25 }, 1, 0)
  judged('功能都没超 1.2 倍但总数超 1.1 倍', { alphaFiller: 20, betaFiller: 43, rootFiller: 24, contractFiller: 24 }, 1, 0)
  judged('少了 class、行数减少', { dropLocalClass: true, alphaFiller: 8, contractFiller: 10 }, 0, 4)
  console.log('[core-size] self-test ok')
}

if (isMain(import.meta.url)) {
  const args = process.argv.slice(2)
  if (args.includes('--self-test')) { selfTest(); process.exit(0) }
  const current = measure()
  if (args.includes('--write-baseline')) {
    writeBaseline(repoRoot, current)
    console.log(`[core-size] 基线已写 ${BASELINE}:${Object.keys(current.features).length} 个核心目录、${classCount(current)} 只 class、核心 ${current.totalLines} 行(契约 ${current.contractLines} 行)`)
    process.exit(0)
  }
  const baseline = readBaseline(repoRoot)
  if (args.includes('--list')) { list(current, baseline); process.exit(0) }
  if (!baseline) {
    console.error(`[core-size] failed: 基线 ${BASELINE} 不在 —— 封板点上跑一次 bun run core:size --write-baseline`)
    process.exit(1)
  }
  const { violations, slack } = judge(current, baseline)
  if (violations.length > 0) {
    console.error(`[core-size] failed: ${violations.length} 处超出封板基线(${BASELINE}):`)
    for (const violation of violations) console.error(`  ${violation}`)
    console.error(`  规矩:${SEALED};行数涨是核心长出了新东西,把它挪进 extensions/<id>/ 或拆成通用原语,不加豁免。排期改表之后再 --write-baseline。`)
    process.exit(1)
  }
  console.log(`[core-size] ok — ${Object.keys(current.features).length} 个核心目录、${classCount(current)} 只 class、核心 ${current.totalLines} 行(基线 ${totalOf(baseline)},总上限 ${Math.floor(totalOf(baseline) * TOTAL_LINES_FACTOR)})`)
  if (slack.length > 0) console.log(`[core-size] ok — 比基线小:${slack.join(';')};bun run core:size --write-baseline 收紧`)
}
