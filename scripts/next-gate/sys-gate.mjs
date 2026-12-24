#!/usr/bin/env node

import fs from 'node:fs'
import path from 'node:path'
import ts from 'typescript'
import { BACKEND_NEXT, blankComments, expectHits, importSpecifiers, isMain, listSourceFiles, readSource, repoRoot, report, resolveRelative, withFixture } from './lib/next-structure.mjs'

const OUTSIDE_MODULES = new Set(['fs', 'fs/promises', 'child_process', 'net', 'node-pty', '@onething/backend-next/process'])
const TOOL_BASES = new Set(['Tool', 'FileTool'])

function toolClasses(source) {
  const tree = ts.createSourceFile('tool.ts', source, ts.ScriptTarget.Latest, true)
  const found = []
  const visit = (node) => {
    if (ts.isClassLike(node)) {
      const base = node.heritageClauses?.find((clause) => clause.token === ts.SyntaxKind.ExtendsKeyword)?.types[0]?.expression
      if (base !== undefined && ts.isIdentifier(base)) found.push({ node, base: base.text, name: node.name?.text ?? null })
    }
    ts.forEachChild(node, visit)
  }
  visit(tree)
  return { tree, found }
}

function globalFetchLines(source) {
  const tree = ts.createSourceFile('tool.ts', source, ts.ScriptTarget.Latest, true)
  const lines = []
  const visit = (node) => {
    if (ts.isCallExpression(node)) {
      const callee = node.expression
      const direct = ts.isIdentifier(callee) && callee.text === 'fetch'
      const viaGlobal = ts.isPropertyAccessExpression(callee) && callee.name.text === 'fetch' && ts.isIdentifier(callee.expression) && callee.expression.text === 'globalThis'
      if (direct || viaGlobal) lines.push(tree.getLineAndCharacterOfPosition(node.getStart()).line + 1)
    }
    ts.forEachChild(node, visit)
  }
  visit(tree)
  return lines
}

export function check(root = repoRoot) {
  const violations = []
  const files = listSourceFiles(root, BACKEND_NEXT)
  const classes = files.flatMap((file) => {
    const source = readSource(root, file)
    if (!/\bextends\b/.test(source)) return []
    const { tree, found } = toolClasses(source)
    return found.map((entry) => ({ ...entry, file, tree }))
  })
  const bases = new Set(TOOL_BASES)
  for (let grew = true; grew;) {
    grew = false
    for (const { base, name } of classes) {
      if (name !== null && bases.has(base) && !bases.has(name)) { bases.add(name); grew = true }
    }
  }
  const tools = classes.filter(({ base }) => bases.has(base))
  for (const { node, file, tree } of tools) {
    for (const member of node.members) {
      if (member.name === undefined || member.name.getText(tree) !== 'effects') continue
      violations.push({ file, line: tree.getLineAndCharacterOfPosition(member.getStart(tree)).line + 1, message: '工具声明里不写 effects:能不能并行写 touches,准不准由 ctx.sys 看实际动作' })
    }
  }
  const reached = new Map()
  const queue = [...new Set(tools.map(({ file }) => file))].map((file) => ({ file, from: file }))
  while (queue.length > 0) {
    const { file, from } = queue.pop()
    if (reached.has(file)) continue
    reached.set(file, from)
    const source = readSource(root, file)
    const shown = file === from ? '' : `(工具 ${path.posix.basename(from)} 用到它)`
    for (const { specifier, line, typeOnly } of importSpecifiers(source)) {
      if (typeOnly) continue
      if (OUTSIDE_MODULES.has(specifier.replace(/^node:/, ''))) violations.push({ file, line, message: `工具自己碰外面:${specifier}${shown};改经 ctx.sys 的 open / start` })
      const next = resolveRelative(file, specifier)
      if (next !== null && fs.existsSync(path.join(root, next))) queue.push({ file: next, from })
    }
    if (blankComments(source).includes('fetch')) {
      for (const line of globalFetchLines(source)) violations.push({ file, line, message: `工具直接调全局 fetch${shown};改经 ctx.sys.fetch` })
    }
  }
  return { violations, scanned: reached.size, tools: tools.length }
}

function selfTest() {
  const at = (name) => `${BACKEND_NEXT}/toolkit/tools/${name}`
  const dirty = {
    [at('toolkit-tool-a.ts')]: [
      "import { Tool } from '../toolkit-tool.js'",
      "import { promises as fs } from 'node:fs'",
      "import { helper } from './toolkit-tool-a-help.js'",
      "export class A extends Tool { readonly effects = ['fs_read']; run() { return fetch('https://x') } }",
    ].join('\n'),
    [at('toolkit-tool-a-help.ts')]: "import { spawn } from 'node:child_process'\nexport const helper = () => globalThis.fetch('https://y')\n",
    [`${BACKEND_NEXT}/extensions/probe/probe-tool.ts`]: "import net from 'net'\nimport { A } from './a.js'\nexport class B extends A {}\n",
  }
  withFixture(dirty, (root) => expectHits('sys-gate', '脏夹具', check(root).violations, 6))
  const clean = {
    [at('toolkit-tool-a.ts')]: [
      "import { Tool, type ToolContext } from '../toolkit-tool.js'",
      "import type { Stats } from 'node:fs'",
      "import type { Place } from './toolkit-tool-shell.js'",
      "export class A extends Tool { run(args, ctx) { return ctx.sys.fetch(args.fetch, 'https://x') } }",
    ].join('\n'),
    [at('toolkit-tool-shell.ts')]: "import { spawn } from 'node:child_process'\nexport const run = () => spawn('ls')\n",
    [`${BACKEND_NEXT}/extensions/wechat/wechat-bot.ts`]: "import fs from 'node:fs'\nexport class Bot extends Base { readonly effects = []; poll() { return fetch('https://z') } }\n",
  }
  withFixture(clean, (root) => expectHits('sys-gate', '干净夹具', check(root).violations, 0))
  console.log('[sys-gate] self-test ok')
}

if (isMain(import.meta.url)) {
  const args = process.argv.slice(2)
  if (args.includes('--self-test')) { selfTest(); process.exit(0) }
  const { violations, scanned, tools } = check()
  if (tools === 0) {
    console.error('[sys-gate] 一只工具都没找到:认工具的办法坏了')
    process.exit(1)
  }
  process.exit(report('sys-gate', violations, { list: args.includes('--list'), scanned, rule: '工具不自己碰文件、进程、网络,只用 ctx.sys;工具用到的相对文件一起算(docs/design/rewrite-2026-10/task-model.md §6.1)。' }))
}
