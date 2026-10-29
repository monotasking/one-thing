import { readFileSync, writeFileSync, existsSync } from 'node:fs'
import path from 'node:path'
import { appRoot, findIndependentNumbers, scanApp } from './control-rules-check.mjs'

const baselineFile = path.resolve(appRoot, '../../docs/audit/control-rules-baseline-2026-10-29.txt')

const fixtures = [
  {
    label: '件直接读一个写死的 token',
    tokens: '--a: 12px;',
    css: '.x { height: var(--a); }',
    expect: ['--a'],
  },
  {
    label: '经规则节派生的不算',
    tokens: '--root: 10px; --r: calc(var(--root) * 0.6);',
    css: '.x { border-radius: var(--r); }',
    expect: ['--root'],
  },
  {
    label: '件里直接写的数算',
    tokens: '',
    css: '.x { font-weight: 600; height: 0; opacity: 1; }',
    expect: ['f font-weight 600'],
  },
  {
    label: '颜色与位置不算',
    tokens: '--c: #fff;',
    css: '.x { color: var(--c); top: 4px; }',
    expect: [],
  },
]

const readTokensFrom = (text) => new Map([...text.matchAll(/(--[\w-]+)\s*:\s*([^;]+);/g)].map((m) => [m[1], m[2].trim()]))

for (const f of fixtures) {
  const got = [...findIndependentNumbers(readTokensFrom(f.tokens), [{ name: 'f', css: f.css }]).keys()].sort()
  if (JSON.stringify(got) !== JSON.stringify([...f.expect].sort())) {
    console.error(`[control-rules] 门自检没过:「${f.label}」应得 ${JSON.stringify(f.expect)},实得 ${JSON.stringify(got)}`)
    process.exit(2)
  }
}

const found = scanApp()
const current = [...found.keys()].sort()

if (process.argv.includes('--init')) {
  if (existsSync(baselineFile)) {
    console.error('[control-rules] 基线已经存在;只许用 --write-baseline 收紧,不许重建')
    process.exit(1)
  }
  writeFileSync(baselineFile, current.join('\n') + '\n')
  console.log(`[control-rules] 基线已建:${current.length} 条`)
  process.exit(0)
}

const baseline = new Set(
  readFileSync(baselineFile, 'utf8')
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean),
)
const added = current.filter((k) => !baseline.has(k))
const gone = [...baseline].filter((k) => !found.has(k))

if (process.argv.includes('--write-baseline')) {
  const kept = [...baseline].filter((k) => found.has(k)).sort()
  writeFileSync(baselineFile, kept.join('\n') + '\n')
  console.log(`[control-rules] 基线收紧到 ${kept.length} 条(删掉 ${gone.length} 条)`)
  if (added.length) {
    console.error(`[control-rules] 另有 ${added.length} 条新增,收紧不会收下它们`)
    process.exit(1)
  }
  process.exit(0)
}

if (added.length) {
  console.error(`[control-rules] FAILED —— ${added.length} 个新的独立数字:`)
  for (const k of added) console.error(`  ${k} = ${found.get(k).value}   (${[...found.get(k).owners].join(', ')})`)
  console.error('\n  规矩:src/ui 的件只读 tokens.css 开头那一节的规则变量(尺寸梯子、控件字、圆角根、高度感、状态),')
  console.error('  不新立写死的数。要的那一档梯子上没有,先在规则节里讨论加一档;正本 apps/desktop-react/docs/control-rules-2026-10.md。')
  process.exit(1)
}
if (gone.length) {
  console.log(`[control-rules] 基线里这 ${gone.length} 条已经不在了,跑 --write-baseline 收紧:`)
  for (const k of gone) console.log(`  - ${k}`)
}
console.log(`[control-rules] ok —— ${current.length} 个独立数字,基线 ${baseline.size} 条`)
