import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { noopLogger } from '@onething/backend-next/logging'
import { Picker } from '@onething/backend-next/pick'
import { nodeFileAccess } from '../../packages/backend-next/extension/extension-files.js'
import { pinyinReadings } from '../../packages/backend-next/extensions/pinyin/pinyin-extension.js'
import { pickFiles, scanWorkdir } from '../../packages/backend-next/extensions/workspace/workspace-files.js'

const SEGMENTS = ['src', 'lib', 'app', 'components', 'utils', 'hooks', 'server', 'client', 'api', 'docs', 'tests', 'fixtures', 'button', 'dialog', 'session', 'picker', 'index', 'main', 'config', 'store']
const HAN = ['文件', '笔记', '中国', '项目', '设计', '会议纪要', '周报', '重构']
const QUERIES = ['main', 'src/comp', 'idx', 'wj', 'wenjian', 'hyjy', 'xyzqk']

function random(seed: number): () => number {
  let state = seed >>> 0
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0
    return state / 2 ** 32
  }
}

function syntheticRepo(files: number): string {
  const root = mkdtempSync(path.join(os.tmpdir(), 'onething-workspace-bench-'))
  const next = random(17)
  const pick = <T>(items: readonly T[]): T => items[Math.floor(next() * items.length)]
  writeFileSync(path.join(root, '.gitignore'), 'dist/\n*.log\n')
  for (let index = 0; index < files; index++) {
    const dirs = Array.from({ length: 1 + Math.floor(next() * 4) }, () => pick(SEGMENTS))
    const name = next() < 0.05 ? `${pick(HAN)}-${index}.md` : `${pick(SEGMENTS)}-${index}.${pick(['ts', 'tsx', 'md', 'json'])}`
    mkdirSync(path.join(root, ...dirs), { recursive: true })
    writeFileSync(path.join(root, ...dirs, name), '')
  }
  for (let index = 0; index < files / 10; index++) {
    mkdirSync(path.join(root, 'node_modules', `pkg-${index % 50}`), { recursive: true })
    writeFileSync(path.join(root, 'node_modules', `pkg-${index % 50}`, `f${index}.js`), '')
    mkdirSync(path.join(root, 'dist'), { recursive: true })
    writeFileSync(path.join(root, 'dist', `out-${index}.js`), '')
  }
  return root
}

const median = (values: readonly number[]): number => [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)]

async function bench(label: string, dir: string): Promise<void> {
  const scans: number[] = []
  let listing = await scanWorkdir(nodeFileAccess, dir, 0)
  for (let run = 0; run < 3; run++) {
    const start = performance.now()
    listing = await scanWorkdir(nodeFileAccess, dir, 0)
    scans.push(performance.now() - start)
  }
  console.log(`[workspace-bench] ${label}:列出 ${listing.paths.length} 个文件${listing.truncated ? '(到上限截断)' : ''},扫一遍中位 ${median(scans).toFixed(0)}ms`)
  const picker = new Picker({ log: noopLogger })
  picker.registerReadingPack({ id: 'bench-pinyin', readings: pinyinReadings }, 'bench')
  const pick = (query: string, texts: readonly string[], options: { readonly limit: number }) => picker.match(query, texts, options)
  const first = performance.now()
  pickFiles(listing, QUERIES[0], 50, pick)
  console.log(`[workspace-bench]   首次挑(含准备全部候选)${(performance.now() - first).toFixed(0)}ms`)
  for (const query of QUERIES) {
    const times: number[] = []
    let items = pickFiles(listing, query, 50, pick)
    for (let run = 0; run < 5; run++) {
      const start = performance.now()
      items = pickFiles(listing, query, 50, pick)
      times.push(performance.now() - start)
    }
    console.log(`[workspace-bench]   「${query}」中位 ${median(times).toFixed(1)}ms,前 3 条:${items.slice(0, 3).map((item) => `${item.path}(${item.match?.tier})`).join(' / ') || '无'}`)
  }
}

const dirs = process.argv.slice(2)
if (dirs.length > 0) {
  for (const dir of dirs) await bench(path.basename(dir), dir)
} else {
  for (const count of [20_000, 100_000]) {
    const root = syntheticRepo(count)
    try {
      await bench(`合成仓库 ${count} 个文件(另有被 .gitignore 与 node_modules 挡掉的 ${count / 5} 个)`, root)
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  }
}
