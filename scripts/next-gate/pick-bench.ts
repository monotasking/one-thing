import { noopLogger } from '@onething/backend-next/logging'
import { Picker } from '@onething/backend-next/pick'
import { pinyinReadings } from '../../packages/backend-next/extensions/pinyin/pinyin-extension.js'

const LATIN_SEGMENTS = ['src', 'lib', 'app', 'components', 'utils', 'hooks', 'server', 'client', 'api', 'docs', 'tests', 'fixtures', 'button', 'dialog', 'session', 'picker', 'index', 'main', 'config', 'store', 'theme', 'layout', 'router', 'models', 'parser', 'render', 'worker', 'scripts', 'assets', 'icons']
const HAN_SEGMENTS = ['文件', '笔记', '中国', '银行', '项目', '设计', '会议纪要', '读书', '旅行计划', '周报', '重构', '网络', '数据库', '模型', '测试']
const EXTENSIONS = ['.ts', '.tsx', '.md', '.json', '.css', '.png']
const QUERIES = ['a', 'src', 'comp', 'idx', 'srccompbtn', 'wj', 'wenjian', 'zhongguo', '文件', 'xyzqk']

function random(seed: number): () => number {
  let state = seed >>> 0
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0
    return state / 2 ** 32
  }
}

function paths(count: number, seed: number): string[] {
  const next = random(seed)
  const pick = <T>(items: readonly T[]): T => items[Math.floor(next() * items.length)]
  return Array.from({ length: count }, (_, index) => {
    const depth = 2 + Math.floor(next() * 5)
    const segments = Array.from({ length: depth }, () => (next() < 0.08 ? pick(HAN_SEGMENTS) : pick(LATIN_SEGMENTS)))
    return `${segments.join('/')}-${index}${pick(EXTENSIONS)}`
  })
}

function titles(count: number, seed: number): string[] {
  const next = random(seed)
  const pick = <T>(items: readonly T[]): T => items[Math.floor(next() * items.length)]
  return Array.from({ length: count }, () => `${pick(HAN_SEGMENTS)}${pick(['的', '和', '与', ' '])}${pick(HAN_SEGMENTS)}${next() < 0.3 ? ` ${pick(LATIN_SEGMENTS)}` : ''}`)
}

const median = (values: readonly number[]): number => [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)]

function bench(label: string, texts: readonly string[]): void {
  const asked = { count: 0 }
  const picker = new Picker({ log: noopLogger })
  picker.registerReadingPack({ id: 'bench-pinyin', readings: (char) => { asked.count += 1; return pinyinReadings(char) } }, 'bench')
  const coldStart = performance.now()
  const coldHits = picker.match(QUERIES[0], texts).length
  const cold = performance.now() - coldStart
  console.log(`[pick-bench] ${label}:${texts.length} 条,首次(含准备全部候选、查读法)「${QUERIES[0]}」${cold.toFixed(1)}ms、${coldHits} 条命中;向读法包要了 ${asked.count} 个字`)
  for (const query of QUERIES) {
    const times: number[] = []
    let hits = 0
    for (let run = 0; run < 7; run++) {
      const start = performance.now()
      hits = picker.match(query, texts).length
      times.push(performance.now() - start)
    }
    const limitedStart = performance.now()
    picker.match(query, texts, { limit: 50 })
    const limited = performance.now() - limitedStart
    console.log(`[pick-bench]   「${query}」中位 ${median(times).toFixed(1)}ms(最慢 ${Math.max(...times).toFixed(1)}ms,limit 50 ${limited.toFixed(1)}ms),${hits} 条命中`)
  }
  console.log(`[pick-bench]   反复挑之后向读法包一共要了 ${asked.count} 个字(同一个字只要一次)`)
}

bench('文件路径', paths(20_000, 7))
bench('文件路径', paths(50_000, 11))
bench('会话标题', titles(5_000, 13))
