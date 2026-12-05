import { useSyncExternalStore } from 'react'
import { ONETHING_ICON_PACK } from './icon-packs/onething'
import { sanitizeIconSlots, type IconAsset, type IconPack } from './icon-pack'

/**
 * **图标包的壳这一侧**:内置包 + 新后端选中的覆盖表。
 *
 * 与 `data/home-dir.ts` 同一形状:模块级一格状态、`useSyncExternalStore` 订阅,
 * 不借 kernel 的 query —— 图标包在一台后端的一生里只在「换包」时变,没有重问、
 * 没有失效、没有键,给它配一台状态机是多余的。
 *
 * ── 为什么默认包在壳里 ──────────────────────────────────────────────────
 * 首帧就有、旧后端与浏览器直开也长得一样;后端只交**覆盖**。解析优先级只有一句:
 *
 *   `包的槽位 ?? 内置包的槽位 ?? null → FileGlyph 退回 lucide / 品牌字标`
 *
 * 所以包可以只换文件夹、只换地球,也可以一路覆盖到 `file.icon.FileCode.js`。
 *
 * ── 后端只服务新后端 ──────────────────────────────────────────────────
 * 真端口动态 import `data/next/icon-pack-next`(它引契约与 client-next,只有
 * `data/next/**` 许引)。旧后端下那条连接永远等不到,这里一直是内置包 ——
 * 不报错、不发通知,因为图标不是用户正在等的东西。
 */

export interface IconPackPort {
  /** 开始听生效的包。回调 `null` = 只有内置包;返回退订。 */
  start(onPack: (pack: IconPack | null) => void): Promise<() => void>
}

let port: IconPackPort | undefined
let overrides: Readonly<Record<string, IconAsset>> = {}
let activeId = 'builtin'
let source: 'builtin' | 'extension' = 'builtin'
let started = false
let generation = 0
let stop: (() => void) | undefined
const listeners = new Set<() => void>()

function emit(): void {
  for (const listener of listeners) listener()
}

function apply(pack: IconPack | null): void {
  overrides = pack ? sanitizeIconSlots(pack.slots) : {}
  activeId = pack?.id ?? 'builtin'
  source = pack && pack.id !== 'builtin' ? 'extension' : 'builtin'
  emit()
}

async function realPort(): Promise<IconPackPort> {
  const { NextIconPacks } = await import('./next/icon-pack-next')
  return new NextIconPacks()
}

function ensureStarted(): void {
  if (started) return
  started = true
  const mine = ++generation
  void (async () => {
    const chosen = port ?? await realPort()
    const off = await chosen.start(apply)
    if (mine !== generation) {
      off()
      return
    }
    stop = off
  })().catch(() => {
    // 连不上新后端、契约不认……都退回内置包。图标不是用户在等的东西。
  })
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  ensureStarted()
  return () => {
    listeners.delete(listener)
  }
}

/** 测试用:换掉端口实现;传 undefined 恢复真的(下一位订阅者到场才起)。 */
export function configureIconPackPort(next: IconPackPort | undefined): void {
  generation += 1
  stop?.()
  stop = undefined
  started = false
  port = next
  overrides = {}
  activeId = 'builtin'
  source = 'builtin'
  emit()
}

/** 测试用:把模块状态清回「还没起、只有内置包」。 */
export function resetIconPackSource(): void {
  configureIconPackPort(undefined)
}

export function iconAssetFor(slot: string): IconAsset | undefined {
  return overrides[slot] ?? ONETHING_ICON_PACK.slots[slot]
}

export function iconPackState(): { id: string; source: 'builtin' | 'extension'; overlayCount: number } {
  return { id: activeId, source, overlayCount: Object.keys(overrides).length }
}

export function useIconAsset(slot: string): IconAsset | undefined {
  return useSyncExternalStore(subscribe, () => iconAssetFor(slot))
}

export { ONETHING_ICON_PACK }

if (import.meta.hot) {
  import.meta.hot.dispose(() => {
    generation += 1
    stop?.()
    stop = undefined
    started = false
    listeners.clear()
  })
}
