import { useEffect, useState } from 'react'
import { filesBackend } from './files-source'

/**
 * markdown 里一条**本机路径**那一张图的字节。
 *
 * ── 为什么不能只给 `file://` ──────────────────────────────────────────
 * 资产层解出来的 `src` 是 `file:///…`(`blocks/asset/resolve.ts` 的 `localReady`)。
 * 那一条只在 **file:// 起源的页面**里取得到 —— 打包后的壳是,dev 服务器
 * (http://localhost:5175)与浏览器壳不是:Chromium 不许 http 页面读本地文件。于是
 * 「打开一份带图的笔记,图全是取不到」正是今天的真机读数,而查看器自己的图片型早就
 * 不这么干了(`viewer-source.ts` 的 `withBackendSource`)。
 *
 * 所以这里走同一条路:把绝对路径交给**文件后端**读字节(`FilesBackend.pictureSource`,
 * 回一只 data URL)。两套后端都有这一格:新后端是 `workspace.readImage`,旧后端经
 * markdown 域的老 RPC 顶上(`legacy-picture-source.ts`,判词在那里)。
 *
 * 两条都成不了(没连后端 / 后端说没权限),组件退回 `file://` —— 打包壳里那就是
 * 能用的那一条,dev 里它会落一行诚实态。
 *
 * ── 形状与缓存 ────────────────────────────────────────────────────────
 * 与 `media-image.ts` 逐字同形:同一条路径只读一次(几个读者共用一发请求)、
 * 最后一个读者离开且那一发已经落定才撤掉这一格、HMR 退役清表。data URL 是几百 KB
 * 到几 MB 的字符串,常驻就是常驻内存;再开一次多发一发 RPC,而占位高度由尺寸表
 * (按 `file://` 那条 `src` 记)兜住,眼睛看不出这一发。
 */

export interface LocalImageState {
  readonly status: 'loading' | 'ready' | 'unavailable'
  readonly src?: string
}

/** 一条绝对路径 → 一只 data URL;`null` = 后端不认这种图(退回 `file://`)。 */
export type LocalImageReader = (path: string) => Promise<string | null>

/**
 * 测试用端口。`undefined` = 用真后端;`null` = 强制「没有这一格」(旧后端那一档)。
 * 与 `media-image.ts` 的 `configureMediaImagePort` 同一口,只是多一个「缺席」的表示。
 */
let port: LocalImageReader | null | undefined

export function configureLocalImagePort(reader: LocalImageReader | null | undefined): void {
  port = reader
}

/**
 * 真后端那一口。**模块级常量**:`useEffect` 的依赖里带着它,每次渲染现写一个箭头
 * 就等于每次换身份、每次重读 —— 那是一条静默的请求风暴。
 *
 * 直取 `filesBackend().pictureSource` 再 `call(backend, …)`:那是一个类方法,
 * 摘下来单独调会丢 `this`(里面要 `this.#deps`);而每次包一层箭头又会换身份。
 */
const backendReader: LocalImageReader = (path) => {
  const backend = filesBackend()
  const read = backend.pictureSource
  return read ? read.call(backend, path) : Promise.resolve(null)
}

/**
 * 这一台此刻有没有「后端读图」这一格 —— 同步、纯(能力自述,不读内容)。
 * 两套后端都交了这一格(见 `files-backend-legacy.ts` / `next/files-next.ts`)。
 */
function readerOf(): LocalImageReader | undefined {
  if (port !== undefined) return port ?? undefined
  return filesBackend().pictureSource ? backendReader : undefined
}

interface ReadEntry {
  result: Promise<string | undefined>
  readers: number
  settled: boolean
  /** 落定之后的值 —— 放大取件口要**同步**拿到它(见 `peekLocalImage`)。 */
  value?: string
}
const reads = new Map<string, ReadEntry>()

/** 同一条路径只读一次;最后一个使用者离开后释放缓存。 */
function acquireLocalImage(path: string, reader: LocalImageReader): { result: Promise<string | undefined>; release: () => void } {
  let entry = reads.get(path)
  if (!entry) {
    const made: ReadEntry = { result: Promise.resolve(undefined), readers: 0, settled: false }
    made.result = (async () => {
      try {
        const dataUrl = await reader(path)
        made.value = dataUrl || undefined
        return made.value
      } catch {
        // 连不上 / 文件不在了 / 没权限:与「后端不认这种图」同一个结局 —— 退回 file://,
        // 由 <img> 自己的 onError 落那一行诚实态。这里不另造第二种失败形状。
        return undefined
      } finally {
        made.settled = true
        if (made.readers === 0 && reads.get(path) === made) reads.delete(path)
      }
    })()
    reads.set(path, made)
    entry = made
  }
  entry.readers += 1
  const held = entry
  let released = false
  return {
    result: held.result,
    release: () => {
      if (released) return
      released = true
      held.readers -= 1
      if (held.readers === 0 && held.settled && reads.get(path) === held) reads.delete(path)
    },
  }
}

/**
 * 已经取到手的那一只 data URL,取不到回 undefined。**不发请求**:
 * 图块檐上的「放大」是同步取件口,它只交已经到过屏幕上的东西。
 */
export function peekLocalImage(path: string): string | undefined {
  const entry = reads.get(path)
  return entry?.settled ? entry.value : undefined
}

/**
 * 一张本机图的加载态。`path` 缺席 = 这一块不是本机路径(远程 / data: / media:);
 * 调用方无条件调 hook(hook 不许条件调用),回 `unavailable` 且什么都不读。
 *
 * 后端没有「读图」这一格时**同步**回 `unavailable`:旧后端的屏幕与从前逐字相同,
 * 不多出一帧占位。换路径时立即撤掉旧 src,晚到的结果不更新新图(与 `useMediaImage`
 * 同一判词)。
 */
export function useLocalImage(path: string | undefined): LocalImageState {
  const reader = path ? readerOf() : undefined
  const [loaded, setLoaded] = useState<{ path: string; state: LocalImageState }>()

  useEffect(() => {
    if (!path || !reader) return
    let current = true
    const lease = acquireLocalImage(path, reader)
    void lease.result.then((src) => {
      if (current) setLoaded({ path, state: src ? { status: 'ready', src } : { status: 'unavailable' } })
    })
    return () => {
      current = false
      lease.release()
    }
  }, [path, reader])

  if (!path || !reader) return { status: 'unavailable' }
  if (loaded?.path === path) return loaded.state
  // 同一条路径别处已经取到手(同一张图在一条消息里出现两次):当场就绪,不画一帧占位。
  const cached = peekLocalImage(path)
  return cached ? { status: 'ready', src: cached } : { status: 'loading' }
}

/** 测试用:清表。 */
export function resetLocalImageCacheForTest(): void {
  reads.clear()
}

if (import.meta.hot) {
  import.meta.hot.dispose(() => {
    reads.clear()
  })
}
