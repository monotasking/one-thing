import { fnv1a } from '../hash'


interface KatexApi {
  renderToString(tex: string, options: Readonly<Record<string, unknown>>): string
}

const KATEX_OPTIONS = {
  displayMode: false,
  throwOnError: true,
  trust: false,
  strict: 'ignore',
  maxExpand: 1000,
  maxSize: 50,
  output: 'htmlAndMathml',
} as const

let ready: Promise<KatexApi> | undefined
let api: KatexApi | undefined

export async function loadKatex(): Promise<KatexApi> {
  ready ??= Promise.all([import('katex'), import('katex/dist/katex.min.css')])
    .then(([module]) => {
      const katex = (module.default ?? module) as unknown as KatexApi
      api = katex
      return katex
    })
    .catch((thrown: unknown) => {
      ready = undefined
      throw thrown
    })
  return ready
}

export function isKatexReady(): boolean {
  return api !== undefined
}

export type MathRendered =
  | { status: 'done'; html: string }
  | { status: 'error'; message: string }

const CACHE = new Map<string, MathRendered>()
const CACHE_MAX = 256

function cacheKey(tex: string, display: boolean): string {
  return `${display ? 'd' : 'i'}:${tex.length}:${fnv1a(tex)}`
}

export function renderTex(tex: string, display: boolean): MathRendered {
  const key = cacheKey(tex, display)
  const hit = CACHE.get(key)
  if (hit) return hit

  const katex = api
  if (!katex) throw new Error('KaTeX 还没拉到 —— renderTex 只在 isKatexReady() 为真时可调')

  if (CACHE.size >= CACHE_MAX) CACHE.clear()
  let result: MathRendered
  try {
    result = { status: 'done', html: katex.renderToString(tex, { ...KATEX_OPTIONS, displayMode: display }) }
  } catch (thrown) {
    result = { status: 'error', message: messageOf(thrown) }
  }
  CACHE.set(key, result)
  return result
}

function messageOf(thrown: unknown): string {
  if (thrown instanceof Error && thrown.message) return thrown.message
  return String(thrown)
}

export function mathCacheSizeForTest(): number {
  return CACHE.size
}

export function resetKatexForTest(): void {
  ready = undefined
  api = undefined
  CACHE.clear()
}
