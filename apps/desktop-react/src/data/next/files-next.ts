import type { ContractClient } from '@onething/client-next/client-next-client'
import { ContractError } from '@onething/contract/contract-define'
import { workspaceContract, type WorkspaceContract, type WorkspaceDirEntry } from '@onething/contract/workspace'
import type { FilesDirectoryEntry } from '@shared/ipc/files'
import { t } from '../../i18n'
import type { MessageKey } from '../../i18n'
import { revealLocalPath, type LocalPathOutcome } from '../../platform/host'
import { HomePathError, type FileRenameOutcome, type FileStatFacts, type FileTextRead, type FilesBackend } from '../files-backend'
import { extensionOf } from '../file-icons'
import { nextApi, whenNextConnected } from './next-connection'
import { nextStream, type NextStream } from './next-stream'

/**
 * **「目录」瓦与查看器的新后端那一套**(S4-d;正本 `docs/design/rewrite-2026-10/workspace.md` §11,
 * `desktop-data-layer.md` §2)。接缝是 `../files-backend.ts`,由 `files-source.ts` 经 `chooseBackend` 挑;文件树、
 * 详情浮层、查看器的组件一个字不改,所以这里把契约 `workspace` 的文件树那几条摆成旧的那几个形:
 *
 *  · **列一层** → `listDir`。条目的 `kind` 只有 `directory` 画成目录,符号链接一律按文件画 —— 与旧面板同一条
 *    (旧后端按 `readdir` 的种类分,链接不算目录;后端的排序也把指向目录的链接排在文件那一组);
 *    字节数与修改时间读不到(`null`)就缺席;一层超过一万条后端只给前一万条,这里照收;
 *  · **详情** → `stat`(跟着链接,与旧 `files.stat` 同义);
 *  · **`~`** → 契约只收绝对路径、`~` 由客户端自己解析:家目录问 `home`(问到一次就记住,一程不会变),
 *    `~` 与 `~/…` 在这里拼成绝对路径;
 *  · **读文本** → `readFile`(二进制只答 `binary`,不算失败);
 *  · **图** → `readImage` 读出字节交一条 `data:` 地址(浏览器壳与 dev 渲染层上 `file://` 取不到);svg 是文本,
 *    `readFile` 读回来拼成 `data:image/svg+xml`;后端不认的格式(bmp / ico / tiff …,`NOT_AN_IMAGE`)与超过 32MB 的
 *    (`TOO_LARGE`)答 `null`,退回 `file://`;
 *  · **定位** → 只在用户屏幕上发生的事(根 CLAUDE.md §9):客户端自己经 `host:client-action` 做,不问后端;
 *  · **改名** → `rename`,失败按错误码换成字典里一句,表里没有的退回后端原话;
 *  · **目录变了** → `watchDir` / `unwatchDir` + 信号 `workspace.dirChanged`。同一条路径不论几个人订只订一份;
 *    订上(后端答了)之后叫一次 `onChange`,契约说的「先 watchDir、答了再 listDir」由这一次兑现;流断过又接上
 *    (`onReady` 的 `first: false`:可能只是断网,也可能后端重拉了、订阅全没了)就把订着的全部重订一遍、退掉旧的
 *    `watchId`(后端换过就答 `removed: false`,不报错),再叫一次 `onChange` —— 断开那段时间里的变化由这一次补上。
 *  · **写回** 没有(新契约没有写文件那一口):接缝上不交 `save`,右键菜单就不画「编辑」。
 *
 * 失败的原话前头带错误码(`DIR_NOT_FOUND: …`),`files-source.classifyFileFailure` 据它分「没权限 / 不在了 / 别的」。
 */

/** 这一侧用到的全局流的那两口(测试换一条假的)。 */
export type NextFilesFeed = Pick<NextStream, 'onSignal' | 'onReady'>

export interface NextFilesDeps {
  readonly workspace: () => Promise<ContractClient<WorkspaceContract>>
  readonly stream: () => NextFilesFeed
  /** 在文件管理器里定位(客户端自己做)。 */
  readonly revealLocal: (path: string) => Promise<LocalPathOutcome>
}

const DEFAULT_DEPS: NextFilesDeps = {
  workspace: () => nextApi(workspaceContract),
  stream: nextStream,
  revealLocal: revealLocalPath,
}

/** 改名失败时换成字典里一句的那几种错误码(`{name}` 是新名字)。 */
const RENAME_ERRORS: Partial<Record<string, MessageKey>> = {
  TARGET_EXISTS: 'files.renameExists',
  INVALID_NAME: 'files.renameInvalid',
  PATH_SENSITIVE: 'files.renameSensitive',
  PATH_NOT_FOUND: 'files.renameMissing',
}

/** 图读不出字节、但浏览器自己也许取得到的那两种:退回 `file://`。 */
const PICTURE_FALLBACK_CODES: ReadonlySet<string> = new Set(['NOT_AN_IMAGE', 'TOO_LARGE'])

function codeOf(error: unknown): string | undefined {
  return error instanceof ContractError ? error.code : undefined
}

/** 一次失败 → 原话(前头带错误码)。 */
export function failureText(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error)
  const code = codeOf(error)
  return code ? `${code}: ${message}` : message
}

/** 一条契约条目 → 树认的那一形(取法见文件头)。 */
export function treeEntryOf(entry: WorkspaceDirEntry): FilesDirectoryEntry {
  return {
    name: entry.name,
    path: entry.path,
    type: entry.kind === 'directory' ? 'directory' : 'file',
    ...(entry.bytes === null ? {} : { size: entry.bytes }),
    ...(entry.modifiedMs === null ? {} : { mtimeMs: entry.modifiedMs }),
  }
}

/** `~` / `~/…` / `~\…` 拼到家目录上(只认这三种写法,与旧后端展开 `~` 的判据同一条)。 */
export function underHome(home: string, path: string): string {
  const rest = path.slice(1).replace(/\\/g, '/').replace(/^\/+/, '')
  const base = home.length > 1 ? home.replace(/\/+$/, '') : home
  if (!rest) return base
  return base === '/' ? `/${rest}` : `${base}/${rest}`
}

/** 一条路径上订着的那一份。 */
interface DirWatch {
  readonly listeners: Set<() => void>
  /** 后端答的那个 `watchId`(还没答 / 订不上是 `null`)。 */
  watchId: string | null
  /** 后端答的归一后的路径(信号里就是它)。 */
  answered: string | null
  /** 每订一次加一;晚到的答复对不上就作废。 */
  generation: number
}

export class NextFilesBackend implements FilesBackend {
  readonly #deps: NextFilesDeps
  readonly #watches = new Map<string, DirWatch>()
  #home: Promise<string> | undefined
  #offFeed: (() => void) | undefined

  constructor(deps: Partial<NextFilesDeps> = {}) {
    this.#deps = { ...DEFAULT_DEPS, ...deps }
  }

  async listDir(path: string): Promise<FilesDirectoryEntry[]> {
    try {
      const listing = await (await this.#deps.workspace()).queries.listDir({ path })
      return listing.entries.map(treeEntryOf)
    } catch (error) {
      throw new Error(failureText(error))
    }
  }

  async stat(path: string): Promise<FileStatFacts> {
    try {
      const stat = await (await this.#deps.workspace()).queries.stat({ path })
      return { path: stat.path, type: stat.kind === 'directory' ? 'directory' : 'file', size: stat.bytes, mtimeMs: stat.modifiedMs }
    } catch (error) {
      throw new Error(failureText(error))
    }
  }

  async resolveHome(path: string): Promise<string> {
    let home: string
    try {
      home = await this.#homePath()
    } catch (error) {
      throw new HomePathError(failureText(error))
    }
    return underHome(home, path)
  }

  async homeDir(): Promise<string | null> {
    return this.#homePath().catch(() => null)
  }

  async readText(path: string, maxBytes: number): Promise<FileTextRead> {
    try {
      const read = await (await this.#deps.workspace()).queries.readFile({ path, maxBytes })
      return { ok: true, content: read.text ?? '', size: read.bytes, isBinary: read.binary, mtimeMs: read.modifiedMs }
    } catch (error) {
      return { ok: false, error: failureText(error) }
    }
  }

  async reveal(path: string): Promise<void> {
    const outcome = await this.#deps.revealLocal(path)
    if (outcome.ok) return
    throw new Error(outcome.reason === 'failed' ? outcome.error : 'this client cannot reveal files')
  }

  async rename(path: string, name: string): Promise<FileRenameOutcome> {
    try {
      const done = await (await this.#deps.workspace()).commands.rename({ path, name })
      return { ok: true, path: done.path }
    } catch (error) {
      const code = codeOf(error)
      const key = code ? RENAME_ERRORS[code] : undefined
      const detail = error instanceof Error ? error.message : String(error)
      return { ok: false, error: key ? t(key, { name }) : detail, detail: key ? detail : undefined }
    }
  }

  async pictureSource(path: string): Promise<string | null> {
    const workspace = await this.#deps.workspace()
    try {
      if (extensionOf(path.slice(path.lastIndexOf('/') + 1)) === 'svg') {
        const read = await workspace.queries.readFile({ path })
        if (read.binary || read.text === null || read.truncated) return null
        return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(read.text)}`
      }
      const image = await workspace.queries.readImage({ path })
      return `data:${image.mime};base64,${image.data}`
    } catch (error) {
      const code = codeOf(error)
      if (code && PICTURE_FALLBACK_CODES.has(code)) return null
      throw new Error(failureText(error))
    }
  }

  async mediaSource(path: string): Promise<string | null> {
    if (typeof URL.createObjectURL !== 'function') return null
    const { baseUrl, token } = await whenNextConnected()
    const response = await fetch(`${baseUrl}/api/workspace/media?path=${encodeURIComponent(path)}`, {
      headers: token ? { authorization: `Bearer ${token}` } : {},
      cache: 'no-store',
    })
    if (!response.ok) return null
    return URL.createObjectURL(await response.blob())
  }

  watchDir(path: string, onChange: () => void): () => void {
    this.#follow()
    let watch = this.#watches.get(path)
    if (!watch) {
      watch = { listeners: new Set(), watchId: null, answered: null, generation: 0 }
      this.#watches.set(path, watch)
      void this.#subscribe(path, watch)
    }
    const held = watch
    held.listeners.add(onChange)
    return () => {
      if (!held.listeners.delete(onChange) || held.listeners.size > 0) return
      if (this.#watches.get(path) === held) this.#watches.delete(path)
      held.generation += 1
      const id = held.watchId
      held.watchId = null
      held.answered = null
      if (id) void this.#unwatch(id)
    }
  }

  /** 退掉所有订阅与流上的两口(这只模块被热更换掉时)。 */
  dispose(): void {
    this.#offFeed?.()
    this.#offFeed = undefined
    for (const watch of this.#watches.values()) {
      watch.generation += 1
      if (watch.watchId) void this.#unwatch(watch.watchId)
    }
    this.#watches.clear()
  }

  #homePath(): Promise<string> {
    if (!this.#home) {
      const asking = this.#deps.workspace().then((workspace) => workspace.queries.home({})).then((answer) => answer.path)
      this.#home = asking
      asking.catch(() => {
        if (this.#home === asking) this.#home = undefined
      })
    }
    return this.#home
  }

  #follow(): void {
    if (this.#offFeed) return
    const stream = this.#deps.stream()
    const offs = [
      stream.onSignal('workspace.dirChanged', (payload) => {
        const parsed = workspaceContract.signals['workspace.dirChanged'].payload.safeParse(payload)
        if (!parsed.success) return
        for (const watch of this.#watches.values()) if (watch.answered === parsed.data.path) notify(watch)
      }),
      stream.onReady(({ first }) => {
        if (first) return
        for (const [path, watch] of this.#watches) void this.#subscribe(path, watch)
      }),
    ]
    this.#offFeed = () => {
      for (const off of offs) off()
    }
  }

  /** 订(或重订)一条路径:答了才记 id;旧的那个退掉;之后叫一次 `onChange`。订不上(目录不在 …)不留监听。 */
  async #subscribe(path: string, watch: DirWatch): Promise<void> {
    watch.generation += 1
    const generation = watch.generation
    const previous = watch.watchId
    let answer: { watchId: string; path: string } | null = null
    try {
      answer = await (await this.#deps.workspace()).commands.watchDir({ path })
    } catch {
      answer = null
    }
    if (watch.generation !== generation || this.#watches.get(path) !== watch) {
      if (answer) void this.#unwatch(answer.watchId)
      return
    }
    watch.watchId = answer?.watchId ?? null
    watch.answered = answer?.path ?? null
    if (previous && previous !== watch.watchId) void this.#unwatch(previous)
    notify(watch)
  }

  async #unwatch(watchId: string): Promise<void> {
    try {
      await (await this.#deps.workspace()).commands.unwatchDir({ watchId })
    } catch {
      // 后端不在了 / 换过了:那个订阅本来就没了。
    }
  }
}

/** 叫一遍订着这条路径的人(一个炸掉不拖累下一个)。 */
function notify(watch: DirWatch): void {
  for (const listener of [...watch.listeners]) {
    try {
      listener()
    } catch {
      // 吞掉:别的订阅者照样要听到。
    }
  }
}
