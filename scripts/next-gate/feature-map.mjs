#!/usr/bin/env node
import fs from 'node:fs'
import path from 'node:path'
import { BACKEND_NEXT, CONTRACT, EXTENSIONS_DIR, byCodeUnit, isMain, listExtensionIds, listSourceFiles, repoRoot } from './lib/next-structure.mjs'
import { GATES } from './run-all.mjs'

const MAP_FILE = '.agents/skills/feature/feature-map.md'
const DESCRIPTIONS_FILE = '.agents/skills/feature/feature-descriptions.json'

function exportedNames(source) {
  const names = []
  for (const match of source.matchAll(/^export (?:async )?(?:class|function|const|let|enum|type|interface) ([A-Za-z_$][\w$]*)/gm)) names.push(match[1])
  for (const match of source.matchAll(/^export (type )?\{([^}]*)\}/gm)) {
    for (const part of match[2].split(',')) {
      const name = part.trim().replace(/^type\s+/, '').split(/\s+as\s+/).pop()
      if (name) names.push(name)
    }
  }
  return [...new Set(names)].sort(byCodeUnit)
}

function testNames(root, dir) {
  const out = []
  for (const file of listSourceFiles(root, dir, { includeTests: true }).filter((f) => f.endsWith('.test.ts'))) {
    const source = fs.readFileSync(path.join(root, file), 'utf8')
    for (const match of source.matchAll(/^\s*it\((['"])((?:\\.|(?!\1).)*)\1/gm)) out.push(match[2])
  }
  return out
}

function coreFeatures(root) {
  const base = path.join(root, BACKEND_NEXT)
  return fs.readdirSync(base, { withFileTypes: true })
    .filter((e) => e.isDirectory() && !['__tests__', 'node_modules', 'http-server', EXTENSIONS_DIR].includes(e.name))
    .map((e) => e.name)
    .filter((name) => fs.existsSync(path.join(base, name, `${name}.ts`)))
    .sort(byCodeUnit)
}

function extensionRows(root) {
  return listExtensionIds(root).map((id) => {
    const file = path.join(root, BACKEND_NEXT, EXTENSIONS_DIR, id, `${id}-extension.ts`)
    const source = fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : ''
    const description = /description:\s*(['"`])((?:\\.|(?!\1).)*)\1/.exec(source)?.[2] ?? ''
    const name = /name:\s*(['"`])((?:\\.|(?!\1).)*)\1/.exec(source)?.[2] ?? ''
    return { id, name, description }
  })
}

function contractFiles(root) {
  return listSourceFiles(root, CONTRACT).filter((f) => !f.includes('/__')).map((f) => path.basename(f, '.ts')).sort(byCodeUnit)
}

function recordTypes(root) {
  const source = fs.readFileSync(path.join(root, CONTRACT, 'session-records.ts'), 'utf8')
  const block = /SESSION_RECORD_TYPES = \[([\s\S]*?)\] as const/.exec(source)?.[1] ?? ''
  return [...block.matchAll(/'([^']+)'/g)].map((m) => m[1])
}

export function render(root = repoRoot) {
  const descriptions = JSON.parse(fs.readFileSync(path.join(root, DESCRIPTIONS_FILE), 'utf8'))
  const missing = []
  const lines = []
  lines.push('# 新后端功能地图')
  lines.push('')
  lines.push('生成物,别手改:`bun run next:feature-map` 重生成,`bun run next:gate` 里的 `feature-map --check` 过期就红。')
  lines.push('每个功能一行:是什么(核心功能读 `feature-descriptions.json`,扩展读清单)、入口交出哪些名字、哪些不变量有测试守着。')
  lines.push('改落点先查这张表,再看 `SKILL.md` 的「挂在哪」。')
  lines.push('')
  lines.push(`## 核心功能(\`${BACKEND_NEXT}/<功能>/<功能>.ts\`)`)
  lines.push('')
  lines.push('| 功能 | 是什么 | 入口交出 | 不变量(测试名) |')
  lines.push('| --- | --- | --- | --- |')
  for (const feature of coreFeatures(root)) {
    const key = `backend-next/${feature}`
    const description = descriptions[key]
    if (!description) missing.push(key)
    const names = exportedNames(fs.readFileSync(path.join(root, BACKEND_NEXT, feature, `${feature}.ts`), 'utf8'))
    const tests = testNames(root, `${BACKEND_NEXT}/${feature}`)
    lines.push(`| \`${feature}\` | ${description ?? '**缺说明**'} | ${names.map((n) => `\`${n}\``).join(' ')} | ${tests.join(';')} |`)
  }
  lines.push('')
  lines.push(`## 扩展(\`${BACKEND_NEXT}/${EXTENSIONS_DIR}/<id>/<id>-extension.ts\`)`)
  lines.push('')
  const extensions = extensionRows(root)
  if (extensions.length === 0) lines.push('还没有。第一只在 S0-3(`deepseek`)。')
  else {
    lines.push('| id | 名字 | 是什么 |')
    lines.push('| --- | --- | --- |')
    for (const row of extensions) lines.push(`| \`${row.id}\` | ${row.name} | ${row.description} |`)
  }
  lines.push('')
  lines.push(`## 契约(\`${CONTRACT}/<文件>.ts\`)`)
  lines.push('')
  lines.push('| 文件 | 是什么 | 交出 |')
  lines.push('| --- | --- | --- |')
  for (const file of contractFiles(root)) {
    const key = `contract/${file}`
    const description = descriptions[key]
    if (!description) missing.push(key)
    const names = exportedNames(fs.readFileSync(path.join(root, CONTRACT, `${file}.ts`), 'utf8'))
    lines.push(`| \`${file}\` | ${description ?? '**缺说明**'} | ${names.map((n) => `\`${n}\``).join(' ')} |`)
  }
  lines.push('')
  lines.push('会话账本记录类型:' + recordTypes(root).map((t) => `\`${t}\``).join(' '))
  lines.push('')
  lines.push('契约测试守着的不变量:' + testNames(root, CONTRACT).join(';'))
  lines.push('')
  lines.push('## 怎么验证')
  lines.push('')
  lines.push(`门(\`bun run next:gate\`,说明在 \`docs/design/rewrite-2026-10/gates.md\`):${GATES.map((g) => `\`${g}\``).join(' ')} + \`feature-map --check\`。`)
  lines.push('冒烟与演练:`bun run next:ledger-smoke`、`bun run next:drill`。类型与单测:`bun run typecheck:next`、`bun run test:next`。')
  lines.push('CLI 命令一列等 S0-4 有了契约生成的子命令再长出来。')
  lines.push('')
  return { text: lines.join('\n'), missing }
}

if (isMain(import.meta.url)) {
  const args = process.argv.slice(2)
  const { text, missing } = render()
  const target = path.join(repoRoot, MAP_FILE)
  if (missing.length > 0) {
    console.error(`[feature-map] failed: ${DESCRIPTIONS_FILE} 里缺这几行的一句话说明:${missing.join(', ')}`)
    console.error('  规矩:每个核心功能与契约文件在 feature-descriptions.json 里一行「是什么」;扩展写在清单的 description 里。')
    process.exit(1)
  }
  if (args.includes('--check')) {
    const current = fs.existsSync(target) ? fs.readFileSync(target, 'utf8') : ''
    if (current !== text) {
      console.error(`[feature-map] failed: ${MAP_FILE} 与代码不一致,跑 bun run next:feature-map 重生成`)
      process.exit(1)
    }
    console.log(`[feature-map] ok — ${MAP_FILE} 与代码一致`)
  } else {
    fs.writeFileSync(target, text)
    console.log(`[feature-map] 已写 ${MAP_FILE}`)
  }
}
