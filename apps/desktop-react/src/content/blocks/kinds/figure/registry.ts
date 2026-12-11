import { fnv1a } from '../../hash'


export interface FigureRendered {
  svg: string
}

export interface FigureKindDef {
  kind: string
  loader?: () => Promise<unknown>
  render: (source: string) => Promise<FigureRendered>
  label?: (source: string) => string | undefined
  toPngHint?: { scale?: number }
}

export class FigureKindRegistry {
  private readonly defs = new Map<string, FigureKindDef>()

  register(def: FigureKindDef): void {
    if (this.defs.has(def.kind)) {
      throw new Error(`图种重复注册:${def.kind}(同一个图种只能有一个渲染器)`)
    }
    this.defs.set(def.kind, def)
  }

  unregister(kind: string, def?: FigureKindDef): void {
    const held = this.defs.get(kind)
    if (!held) return
    if (def && held !== def) return
    this.defs.delete(kind)
  }

  resolve(kind: string): FigureKindDef | undefined {
    return this.defs.get(kind)
  }

  has(kind: string): boolean {
    return this.defs.has(kind)
  }
}

export interface ImportMetaHot {
  dispose(cb: () => void): void
}

const registry = new FigureKindRegistry()

export function registerFigureKind(def: FigureKindDef, hot?: ImportMetaHot): void {
  registry.register(def)
  hot?.dispose(() => registry.unregister(def.kind, def))
}

export function resolveFigureKind(kind: string): FigureKindDef | undefined {
  return registry.resolve(kind)
}

export function isFigureKindRegistered(kind: string): boolean {
  return registry.has(kind)
}


export type FigureEntry =
  | { status: 'rendering' }
  | { status: 'done'; svg: string }
  | { status: 'error'; message: string }

const CACHE = new Map<string, FigureEntry>()
const CACHE_MAX = 32

export function figureCacheKey(kind: string, source: string): string {
  return `${kind}:${source.length}:${fnv1a(source)}`
}

export function readFigureEntry(kind: string, source: string): FigureEntry | undefined {
  return CACHE.get(figureCacheKey(kind, source))
}

export function cachedFigureSvg(kind: string, source: string): string | undefined {
  const entry = readFigureEntry(kind, source)
  return entry?.status === 'done' ? entry.svg : undefined
}

export async function renderFigure(def: FigureKindDef, source: string): Promise<FigureEntry> {
  const key = figureCacheKey(def.kind, source)
  const hit = CACHE.get(key)
  if (hit && hit.status !== 'rendering') return hit

  if (CACHE.size >= CACHE_MAX) CACHE.clear()
  CACHE.set(key, { status: 'rendering' })

  try {
    if (def.loader) await def.loader()
    const { svg } = await def.render(source)
    const done: FigureEntry = { status: 'done', svg }
    CACHE.set(key, done)
    return done
  } catch (thrown) {
    const failed: FigureEntry = { status: 'error', message: messageOf(thrown) }
    CACHE.set(key, failed)
    return failed
  }
}

function messageOf(thrown: unknown): string {
  if (thrown instanceof Error && thrown.message) return thrown.message
  return String(thrown)
}

export function clearFigureCacheForTest(): void {
  CACHE.clear()
}
