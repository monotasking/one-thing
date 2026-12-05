import { useEffect, useState } from 'react'
import { filesBackend } from './files-source'
import type { FilesBackend } from './files-backend'

/**
 * Obsidian 嵌入(`![[x.png]]`)里的那个**名字**是库里的哪个文件。
 *
 * ── 判据从哪儿来 ────────────────────────────────────────────────────────
 * 全在**库自己的本地配置**里,不在壳里猜:
 *
 *  1. 这份文档属于哪个库 —— 从文档目录往上找,第一个带 `.obsidian/` 的目录就是库根
 *     (Obsidian 自己的判据:一个库就是一棵带 `.obsidian` 的目录树)。
 *  2. 附件放哪 —— 读 `<库>/.obsidian/app.json` 的 `attachmentFolderPath`,四种语义
 *     与 Obsidian 逐条对应(`''`/`'/'` = 库根,`'./'` = 文档同目录,`'./sub'` =
 *     文档同级的子目录,其余 = 库下的固定目录)。这是「**优先找 Obsidian 的本地配置**」
 *     那一句的落点:先按库配置算出来的附件目录找,再退到同目录与库根。
 *  3. 带目录的名字(`![[sub/x.png]]`)是**库相对**的(Obsidian 的 wikilink 路径都从
 *     库根算起),所以先按库根拼,再按文档目录拼。
 *
 * 每一步都要问文件后端(`stat` / `readText`),所以这个模块是异步的;它只交出
 * **绝对路径**,字节照旧由 `data/local-image.ts` 那一套去读(dev 与浏览器壳里
 * `file://` 取不到,判词在那里)。
 *
 * ── 没找到就是没找到 ────────────────────────────────────────────────────
 * 不做整库按名遍历:一个几万文件的库为了预览一张图扫一遍盘,比「这张图没找到」贵
 * 得多。库配置、文档目录、库根三处都没有,就诚实地说没找到(图块画一行诚实态)。
 *
 * ── 答案的寿命 ──────────────────────────────────────────────────────────
 * 按(文档目录, 名字)记,活到这个模块实例退役为止:库根、库配置、解出来的路径三张
 * 表都配 HMR 退役。文件后来才建出来时这一格还是「没找到」—— 切走再切回同一份文档
 * 不会自动重试,这是**一次查找**的代价,不是一条实时索引。
 */

export interface ObsidianEmbedState {
  readonly status: 'loading' | 'ready' | 'missing' | 'unavailable'
  readonly path?: string
}

/** 解析要的那两口(文件后端的能力子集;测试换成假的)。 */
export type ObsidianEmbedPort = Pick<FilesBackend, 'stat' | 'readText'>

let port: ObsidianEmbedPort | undefined

/** 测试用:换掉端口实现。传 undefined 恢复真后端。 */
export function configureObsidianEmbedPort(next: ObsidianEmbedPort | undefined): void {
  port = next
}

/** 真后端那一份:**整体交出去**,不摘方法 —— 那是类方法,摘下来单独调会丢 `this`。 */
function portNow(): ObsidianEmbedPort {
  return port ?? filesBackend()
}

/** `.obsidian/app.json` 只读开头一段:它是几十行的配置,不是文档。 */
const APP_CONFIG_MAX_BYTES = 64 * 1024

/** 库根:一个目录的 Promise(同一个目录只往上问一次)。 */
const vaultRoots = new Map<string, Promise<string | null>>()
/** 库配置里的 `attachmentFolderPath`:`undefined` = 没有这一格 / 读不到。 */
const attachmentFolders = new Map<string, Promise<string | undefined>>()
/** 解析结果:`undefined` = 三处都没有这个文件。 */
const resolutions = new Map<string, Promise<string | undefined>>()
/** 已经落定的解析结果(同步取件口与「已经解过」的快路都读它)。 */
const settled = new Map<string, string | undefined>()

function join(base: string, name: string): string {
  const left = base.replace(/\/+$/, '')
  if (!left) return `/${name.replace(/^\/+/, '')}`
  return `${left}/${name.replace(/^\/+/, '')}`
}

/** 文档目录:去掉尾斜杠;空串当根(空 baseDir 由调用方挡在外面)。 */
function dirOf(baseDir: string): string {
  const trimmed = baseDir.trim().replace(/\/+$/, '')
  return trimmed || '/'
}

/** 名字先解一次百分号编码(markdown 里空格常写成 `%20`),再剥 `#` 之后那一段。 */
function cleanTarget(target: string): string {
  const head = target.split('#')[0]?.trim() ?? ''
  if (!head) return ''
  try {
    return decodeURIComponent(head)
  } catch {
    return head
  }
}

async function isFile(p: ObsidianEmbedPort, path: string): Promise<boolean> {
  try {
    const facts = await p.stat(path)
    return facts.type !== 'directory'
  } catch {
    return false
  }
}

async function isDirectory(p: ObsidianEmbedPort, path: string): Promise<boolean> {
  try {
    const facts = await p.stat(path)
    return facts.type !== 'file'
  } catch {
    return false
  }
}

function vaultRootOf(p: ObsidianEmbedPort, dir: string): Promise<string | null> {
  const cached = vaultRoots.get(dir)
  if (cached) return cached
  const pending = (async () => {
    let current = dir
    for (;;) {
      if (await isDirectory(p, join(current, '.obsidian'))) return current
      if (current === '/' || current === '') return null
      const at = current.lastIndexOf('/')
      current = at <= 0 ? '/' : current.slice(0, at)
    }
  })()
  vaultRoots.set(dir, pending)
  return pending
}

function attachmentFolderOf(p: ObsidianEmbedPort, vault: string): Promise<string | undefined> {
  const cached = attachmentFolders.get(vault)
  if (cached) return cached
  const pending = (async () => {
    const read = await p.readText(join(vault, '.obsidian/app.json'), APP_CONFIG_MAX_BYTES)
    if (!read.ok) return undefined
    try {
      const parsed = JSON.parse(read.content) as { attachmentFolderPath?: unknown }
      return typeof parsed.attachmentFolderPath === 'string' ? parsed.attachmentFolderPath : undefined
    } catch {
      // 配置写坏了不是错误:按「没有这一格」处理,走同目录 / 库根那两条。
      return undefined
    }
  })()
  attachmentFolders.set(vault, pending)
  return pending
}

/**
 * `attachmentFolderPath` 的四种语义 → 一个绝对目录(与 Obsidian 逐条对应,
 * 与 `packages/backend/note/note-link-format.ts` 的 `resolveAttachmentFolder` 同一张表)。
 */
function attachmentBase(setting: string, vault: string, docDir: string): string {
  const trimmed = setting.trim()
  if (trimmed === '' || trimmed === '/') return vault
  if (trimmed === './') return docDir
  if (trimmed.startsWith('./')) return join(docDir, trimmed.slice(2))
  return join(vault, trimmed)
}

async function resolveEmbed(p: ObsidianEmbedPort, baseDir: string, target: string): Promise<string | undefined> {
  const name = cleanTarget(target)
  if (!name) return undefined
  const dir = dirOf(baseDir)
  const vault = await vaultRootOf(p, dir)
  const candidates: string[] = []
  const bare = !name.includes('/')

  if (vault) {
    if (bare) {
      const configured = await attachmentFolderOf(p, vault)
      // 库配置优先:附件目录是 Obsidian 自己放附件的地方,也是最常见的落点。
      if (configured !== undefined) candidates.push(join(attachmentBase(configured, vault, dir), name))
      candidates.push(join(dir, name))
    }
    candidates.push(join(vault, name))
  }
  candidates.push(join(dir, name))

  for (const candidate of [...new Set(candidates)]) {
    if (await isFile(p, candidate)) return candidate
  }
  return undefined
}

function resolutionOf(baseDir: string, target: string): Promise<string | undefined> {
  const key = `${baseDir}\u0000${target}`
  const cached = resolutions.get(key)
  if (cached) return cached
  const pending = resolveEmbed(portNow(), baseDir, target).then((path) => {
    settled.set(key, path)
    return path
  })
  resolutions.set(key, pending)
  return pending
}

/**
 * 已经解出来的那条绝对路径,没解到回 undefined。**不发请求** —— 檐上的「放大」
 * 是同步取件口,它只交已经到过屏幕上的东西(与 `peekLocalImage` 同一口)。
 */
export function peekObsidianEmbed(baseDir: string | undefined, target: string | undefined): string | undefined {
  if (!baseDir || !target) return undefined
  return settled.get(`${baseDir}\u0000${target}`)
}

/**
 * 一枚嵌入此刻解到哪一步。`baseDir` / `target` 缺席 = 这一块不是嵌入(调用方
 * 无条件调 hook,hook 不许条件调用),回 `unavailable` 且什么都不读。
 */
export function useObsidianEmbed(baseDir: string | undefined, target: string | undefined): ObsidianEmbedState {
  const [loaded, setLoaded] = useState<{ key: string; state: ObsidianEmbedState }>()

  useEffect(() => {
    if (!baseDir || !target) return
    const key = `${baseDir}\u0000${target}`
    let current = true
    void resolutionOf(baseDir, target).then((path) => {
      if (current) setLoaded({ key, state: path ? { status: 'ready', path } : { status: 'missing' } })
    })
    return () => {
      current = false
    }
  }, [baseDir, target])

  if (!baseDir || !target) return { status: 'unavailable' }
  const key = `${baseDir}\u0000${target}`
  if (loaded?.key === key) return loaded.state
  // 别处已经解过(同一枚嵌入在同一份文档里出现两次):当场就绪,不画一帧占位。
  const cached = settled.get(key)
  return cached ? { status: 'ready', path: cached } : { status: 'loading' }
}

/** 测试用:清表。 */
export function resetObsidianEmbedCacheForTest(): void {
  vaultRoots.clear()
  attachmentFolders.clear()
  resolutions.clear()
  settled.clear()
}

if (import.meta.hot) {
  import.meta.hot.dispose(() => {
    vaultRoots.clear()
    attachmentFolders.clear()
    resolutions.clear()
    settled.clear()
  })
}
