#!/usr/bin/env node

import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { BACKEND_NEXT, CONTRACT, EXTENSIONS_DIR, extensionOf, isMain, isTestPath, repoRoot } from './lib/next-structure.mjs'

export const SCORECARD_FILE = 'docs/audit/extension-scorecard-2026-10.md'
const TAGGED = /^\[T(\d+)\]\s*(.*)$/
const PRIMITIVE = /\((S\d-[a-z]) 原语\)$/
const ROSTERS = new Set([`${BACKEND_NEXT}/${EXTENSIONS_DIR}/builtin-extensions.ts`, `${CONTRACT}/contract-roster.ts`])

function git(args, root) {
  return execFileSync('git', args, { cwd: root, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 })
}

function commits(root) {
  return git(['log', '--reverse', '--format=%h%x09%s'], root).split('\n').filter(Boolean).map((line) => {
    const tab = line.indexOf('\t')
    return { hash: line.slice(0, tab), subject: line.slice(tab + 1) }
  })
}

function numstat(root, hash) {
  return git(['diff', '--numstat', `${hash}^`, hash], root).split('\n').filter(Boolean).map((line) => {
    const [added, deleted, file] = line.split('\t')
    return { file, added: added === '-' ? 0 : Number(added), deleted: deleted === '-' ? 0 : Number(deleted) }
  })
}

export function classify(file) {
  if (extensionOf(file)) return 'extension'
  if (ROSTERS.has(file)) return 'roster'
  if (file.startsWith('skills/feature/')) return 'map'
  if (file.startsWith('scripts/next-gate/')) return 'gate'
  if (file.startsWith(`${CONTRACT}/`)) return isTestPath(file) ? 'contract-test' : 'contract'
  if (file.startsWith(`${BACKEND_NEXT}/`)) return isTestPath(file) ? 'core-test' : 'core'
  return 'other'
}

const sum = (rows) => rows.reduce((acc, r) => ({ added: acc.added + r.added, deleted: acc.deleted + r.deleted }), { added: 0, deleted: 0 })
const plusMinus = ({ added, deleted }) => (added === 0 && deleted === 0 ? '0' : `+${added}/−${deleted}`)
const short = (file) => file.replace(`${BACKEND_NEXT}/`, '').replace(`${CONTRACT}/`, 'contract/')

export function render(root = repoRoot) {
  const all = commits(root)
  const tagged = all.filter((c) => TAGGED.test(c.subject))
  const primitives = all.filter((c) => PRIMITIVE.test(c.subject))
  const lines = [
    '# 扩展性试车成绩表(S1)',
    '',
    `由 \`bun run next:scorecard\` 从提交历史生成(标题带 \`[Tn]\` 的提交算题目,标题以「(S1-x 原语)」收尾的提交算为试车补的原语);\`--check\` 由 \`next:gate\` 跑,与历史不一致就红。每题记三个数:功能目录外动了哪些文件、核心改了几行、加了什么原语(原语单独一表)。审的规矩(排期 S1-e):题目要改核心且不是「加原语」,回 S0 改骨架。`,
    '',
    '## 题目',
    '',
    '| 题 | 提交 | 扩展目录内 | 功能目录外动了 | 核心改了 |',
    '| --- | --- | --- | --- | --- |',
  ]
  const coreTotal = { added: 0, deleted: 0 }
  for (const commit of tagged) {
    const [, n, title] = TAGGED.exec(commit.subject)
    const rows = numstat(root, commit.hash).map((r) => ({ ...r, kind: classify(r.file) }))
    const inside = rows.filter((r) => r.kind === 'extension')
    const outside = rows.filter((r) => r.kind !== 'extension')
    const core = rows.filter((r) => r.kind === 'core')
    const coreSum = sum(core)
    coreTotal.added += coreSum.added
    coreTotal.deleted += coreSum.deleted
    const ids = [...new Set(inside.map((r) => extensionOf(r.file)))]
    const outsideText = outside.length === 0 ? '无' : outside.map((r) => `\`${short(r.file)}\` ${plusMinus(r)}`).join('<br>')
    const coreText = core.length === 0 ? '0 行' : `${plusMinus(coreSum)}:${core.map((r) => `\`${short(r.file)}\``).join('、')}`
    lines.push(`| T${n} | \`${commit.hash}\` ${title.split(' —— ')[0].replace(/^新后端:/, '')} | ${ids.length === 0 ? '(核心笔)' : `${ids.map((id) => `\`${id}\``).join(' ')} ${plusMinus(sum(inside))}`} | ${outsideText} | ${coreText} |`)
  }
  lines.push('', `题目提交 ${tagged.length} 笔,核心改动合计 ${plusMinus(coreTotal)}。`, '', '## 为试车补的原语(核心改动,单独审)', '', '| 提交 | 动了 |', '| --- | --- |')
  for (const commit of primitives) {
    const rows = numstat(root, commit.hash)
    lines.push(`| \`${commit.hash}\` ${commit.subject.split(' —— ')[0].replace(/^新后端:/, '')} | ${rows.map((r) => `\`${short(r.file)}\` ${plusMinus(r)}`).join('<br>')} |`)
  }
  lines.push('')
  return lines.join('\n')
}

if (isMain(import.meta.url)) {
  const text = render()
  const target = path.join(repoRoot, SCORECARD_FILE)
  if (process.argv.includes('--check')) {
    const current = fs.existsSync(target) ? fs.readFileSync(target, 'utf8') : ''
    if (current !== text) {
      console.error(`[scorecard] failed: ${SCORECARD_FILE} 与提交历史不一致,跑 bun run next:scorecard 重生成`)
      process.exit(1)
    }
    console.log(`[scorecard] ok — ${SCORECARD_FILE} 与提交历史一致`)
    process.exit(0)
  }
  fs.mkdirSync(path.dirname(target), { recursive: true })
  fs.writeFileSync(target, text)
  console.log(`[scorecard] 写了 ${SCORECARD_FILE}`)
}
