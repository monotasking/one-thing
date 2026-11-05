#!/usr/bin/env node
/**
 * `npm run squeeze-gate` —— squeeze-check 的**棘轮**。
 *
 * 基线 `docs/audit/squeeze-baseline-2026-08-30.txt` 是开工时的存量(7 条)。
 * 规则只有两句:
 *  · 出现基线里没有的条目 = 红(新代码不许再写「会拉伸却不能收缩」的块);
 *  · 基线里的条目消失了 = 绿,并提醒把那一行从基线里删掉(只减不增)。
 *
 * 比对的键是**文件 + 选择器**,不含行号 —— 理由写在基线文件的头几行。
 */
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { findSelfContainerQueries, findViolations, selfContainerQueriesIn } from './squeeze-check.mjs'

const selfContainerFixtures = [
  {
    label: '长写,选中声明了这个名字的类',
    css: '.a { container-type: inline-size; container-name: n; }\n@container n (max-width: 1px) {\n  .a { color: red; }\n}',
    expect: ['3 @container n .a'],
  },
  {
    label: '简写',
    css: '.a { container: n / inline-size; } @container n (max-width: 1px) { .a { color: red; } }',
    expect: ['1 @container n .a'],
  },
  {
    label: '一个容器有两个名字',
    css: '.a { container-type: size; container-name: n m; } @container m (max-width: 1px) { .a { color: red; } }',
    expect: ['1 @container m .a'],
  },
  {
    label: '主体带修饰、在选择器列表里、在外层后代位置',
    css: '.a { container: n / size; } @container n (max-width: 1px) { .b, .c .a[data-x="y z"]:hover { color: red; } }',
    expect: ['1 @container n .a'],
  },
  {
    label: '匿名查询选中声明了容器的类',
    css: '.a { container-type: inline-size; } @container (max-width: 1px) { .a { color: red; } }',
    expect: ['1 @container .a'],
  },
  {
    label: '容器的子元素不算',
    css: '.a { container: n / size; } @container n (max-width: 1px) { .a > .b, .a .c { color: red; } }',
    expect: [],
  },
  {
    label: '容器的伪元素不算',
    css: '.a { container: n / size; } @container n (max-width: 1px) { .a::before { color: red; } }',
    expect: [],
  },
  {
    label: '量别的名字不算',
    css: '.a { container: n / size; } @container m (max-width: 1px) { .a { color: red; } }',
    expect: [],
  },
  {
    label: '只出现在函数参数里不算',
    css: '.a { container: n / size; } @container n (max-width: 1px) { .b:not(.a, .c) { color: red; } }',
    expect: [],
  },
  {
    label: '关掉容器不算',
    css: '.a { container-type: normal; container-name: none; } @container (max-width: 1px) { .a { color: red; } }',
    expect: [],
  },
  {
    label: '在查询外面不算',
    css: '.a { container: n / size; } .a { color: red; } @container n (max-width: 1px) { .b { color: red; } }',
    expect: [],
  },
  {
    label: '注释里的不算',
    css: '.a { container: n / size; } /* @container n (max-width: 1px) { .a { color: red; } } */',
    expect: [],
  },
]

for (const fixture of selfContainerFixtures) {
  const got = selfContainerQueriesIn(fixture.css)
  if (JSON.stringify(got) !== JSON.stringify(fixture.expect)) {
    console.error(`[squeeze-gate] 门自检没过:「${fixture.label}」应得 ${JSON.stringify(fixture.expect)},实得 ${JSON.stringify(got)}`)
    process.exit(2)
  }
}

const appRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const baselineFile = path.resolve(appRoot, '../../docs/audit/squeeze-baseline-2026-08-30.txt')

/** `src/x.module.css:66 .title` → `src/x.module.css .title` */
const key = (line) => line.replace(/:\d+\s+/, ' ')

const baseline = new Set(
  readFileSync(baselineFile, 'utf-8')
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => l && !l.startsWith('#')),
)

const current = findViolations()
const currentKeys = new Map(current.map((line) => [key(line), line]))

const added = [...currentKeys].filter(([k]) => !baseline.has(k)).map(([, line]) => line)
const gone = [...baseline].filter((k) => !currentKeys.has(k))

if (gone.length) {
  console.log(`[squeeze-gate] 基线里这 ${gone.length} 条已经不在了,可以从基线删掉:`)
  for (const k of gone) console.log(`  - ${k}`)
}

if (added.length) {
  console.error(`\n[squeeze-gate] FAILED —— ${added.length} 条新的「会拉伸、却没解开收缩下界」:`)
  for (const line of added) console.error(`  ${line}`)
  console.error(
    '\n  律一:一行里可伸缩的文本件必须同时有 min-width: 0(column flex 里是 min-height: 0)'
      + '\n  与一条截断策略;不承担伸缩的件一律 flex: none。'
      + '\n  法条见 docs/design/react-shell-squeeze-rules-2026-08.md。',
  )
}

const selfContainerQueries = findSelfContainerQueries()

if (selfContainerQueries.length) {
  console.error(`\n[squeeze-gate] FAILED —— ${selfContainerQueries.length} 条 @container 选中了容器自己:`)
  for (const line of selfContainerQueries) console.error(`  ${line}`)
  console.error(
    '\n  容器查询只量祖先,量不到容器自己:这条规则要么永远不生效,要么量的是更外面的容器。'
      + '\n  改容器自己的排布,让容器的布局固定,由查询移动它的子元素(判例 src/content/settings/Settings.module.css)。'
      + '\n  法条见 docs/design/react-shell-squeeze-rules-2026-08.md。',
  )
}

if (added.length || selfContainerQueries.length) process.exit(1)

console.log(
  `\n[squeeze-gate] ok —— ${current.length} 条,全在基线内(基线 ${baseline.size} 条);@container 选中容器自己 0 条`,
)
