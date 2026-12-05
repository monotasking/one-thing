import type { FilesDirectoryEntry } from '@shared/ipc/files'

/**
 * **「目录」瓦(文件树)与查看器的数据层接缝**(S4-d;正本 `docs/design/rewrite-2026-10/desktop-data-layer.md` §2,
 * 后端那一侧是 `docs/design/rewrite-2026-10/workspace.md` §11)。
 *
 * 文件树、详情浮层、查看器、检索面的 peek、家目录那一格要后端答的,收成下面这一张表。两套实现:
 *  · 旧后端 `files-backend-legacy.ts`:`files` RPC 域的那几条(`listDirectory` / `stat` / `readContent` /
 *    `saveContent` / `revealTarget`),外加 `GET /api/capabilities` 的 `homeDir`;
 *  · 新后端 `next/files-next.ts`:契约 `workspace` 的文件树那几条(`listDir` / `stat` / `readFile` / `readImage` /
 *    `rename` / `watchDir` / `home`),信号 `workspace.dirChanged`。
 * 挑哪一套只在 `files-source.ts` 的 `filesBackend()` 判;缓存、展开态、竞速、分型都留在各自的 source 里,两套共用。
 *
 * ── 可选的那四格是**能力自述** ───────────────────────────────────────────
 * 一套实现做不到的事就不交那一格,界面问「这一格在不在」决定画不画那一项 —— 组件里没有「新后端时怎样」的分支:
 *  · `save`(查看器的轻编辑):只有旧后端有写文件那一口,新契约没有;没有它右键菜单就不画「编辑」;
 *  · `rename`(树上改名):只有新契约有;旧端口从来没开过 `files.rename`,所以旧后端下菜单照旧没有「重命名」;
 *  · `watchDir`(目录变了树自己跟上):只有新契约有;旧后端下照旧靠面板头上那颗「重新读取」;
 *  · `pictureSource`(图片的字节从后端来):两套都交 —— 新契约走 `workspace.readImage`;
 *    旧后端经 markdown 域的 `resolveAsset` 顶上(`legacy-picture-source.ts`)。交出它之后
 *    查看器的图片型与 markdown 图在任何一端都不再依赖 `file://`(dev / 浏览器壳取不到)。
 *
 * ── 失败怎么交 ────────────────────────────────────────────────────────────
 * 读一层 / 读详情 / 定位失败一律**抛** `Error`,`message` 是后端原话(调用方的 query 把它记进 `error`,与旧内容并陈);
 * 「这句原话属于哪一档」(没权限 / 不在了 / 别的)由 `files-source.classifyFileFailure` 判,所以新实现把错误码放在
 * 原话前头(`DIR_NOT_FOUND: …`,与旧后端 `ENOENT: …` 同一个写法)。读文本、写回、改名的失败是**返回值**:
 * 查看器要把「读不到」定成一种诚实态,写回要分「撞车」与「没写成」,改名要说一句人话。
 */

/**
 * 一条路径的详情(文件详情浮层那四格)。**缺格如实缺席**:后端不保证给 `size` / `mtimeMs`(目录尤其),
 * 缺了浮层画一道 `—`,不拿 0 B 和 1970-01-01 顶。
 */
export interface FileStatFacts {
  /** 后端真正看到的那条绝对路径(`~` 已展开),以它为准。 */
  path: string
  /** 跟着符号链接认出来的类型 —— 链接指向哪儿只有后端知道,它压过树上那一格。 */
  type?: 'file' | 'directory'
  size?: number
  mtimeMs?: number
}

/**
 * 展不开 `~` 的那一种失败。**`backendError` 是后端原话**(可能缺席 —— 后端只答了一句「没成」),消费方要把它
 * 原样画出来,所以它单独一格,不糊进 `message`。
 */
export class HomePathError extends Error {
  readonly backendError: string | undefined
  constructor(backendError: string | undefined) {
    super(backendError ?? 'home path did not resolve')
    this.name = 'HomePathError'
    this.backendError = backendError
  }
}

/** 读一个文件的开头一段(查看器 / peek)。 */
export type FileTextRead =
  | {
      readonly ok: true
      /** 读回来的那一段。 */
      readonly content: string
      /** 文件**真实**字节数(不是读回来那一段的长度)。 */
      readonly size: number
      /** 后端的判断;缺席 = 后端没说。 */
      readonly isBinary: boolean | undefined
      readonly mtimeMs: number | undefined
    }
  | { readonly ok: false; readonly error: string | undefined }

/** 写回一个文件(查看器的轻编辑)。撞车(盘上被别人改过)与普通失败是两句话。 */
export type FileSaveOutcome =
  | { readonly ok: true; readonly mtimeMs: number | undefined }
  | { readonly ok: false; readonly conflict: boolean; readonly error: string | undefined }

/** 同目录改名。失败时 `error` 是一句给人看的话,`detail` 是后端原话。 */
export type FileRenameOutcome =
  | { readonly ok: true; readonly path: string }
  | { readonly ok: false; readonly error: string; readonly detail: string | undefined }

export interface FilesBackend {
  /** 列一层。只收绝对路径(`~` 先经 `resolveHome`)。后端说不行就抛,原话在 `message` 里。 */
  listDir(path: string): Promise<FilesDirectoryEntry[]>
  /** 一条路径的详情。后端说不行就抛。 */
  stat(path: string): Promise<FileStatFacts>
  /** 把一条以 `~` 起笔的路径展成绝对路径。展不开抛 `HomePathError`。 */
  resolveHome(path: string): Promise<string>
  /** 家目录(把路径的家目录前缀画成 `~` 用)。拿不到 / 不该知道答 `null`,**不抛**。 */
  homeDir(): Promise<string | null>
  /** 读一个文件的前 `maxBytes` 字节。 */
  readText(path: string, maxBytes: number): Promise<FileTextRead>
  /** 在文件管理器里定位。没成就抛,原话在 `message` 里(可能是空串)。 */
  reveal(path: string): Promise<void>
  /** 写回。`expectedMtimeMs` 是乐观锁。缺席 = 这一套写不了文件(见文件头)。 */
  readonly save?: (path: string, content: string, expectedMtimeMs: number | undefined) => Promise<FileSaveOutcome>
  /** 同目录改名(`name` 只是新名字)。缺席 = 这一套改不了名。 */
  readonly rename?: (path: string, name: string) => Promise<FileRenameOutcome>
  /**
   * 订一个目录这一层的变化:变了就叫 `onChange`(调用方据此重读那一层)。订上之后也叫一次 —— 订上之前那一小段
   * 的变化由这一次补上;后端重启、流断过又接上时同样再叫一次。交回退订。缺席 = 这一套不会告诉你目录变了。
   */
  readonly watchDir?: (path: string, onChange: () => void) => () => void
  /**
   * 一张图的 `src`(由后端读出字节)。答 `null` = 这种图后端不认,退回 `file://`。读不到就抛,原话在 `message` 里。
   * 缺席 = 图一律是 `file://`。
   */
  readonly pictureSource?: (path: string) => Promise<string | null>
  /**
   * 一段音频 / 视频的 `src`(由后端流出来,交 blob 地址)。答 `null` = 后端取不到,退回 `file://`。
   * 缺席 = 播放条一律是 `file://`(旧后端在打包壳里成立,dev / 浏览器面由浏览器自己报错)。
   */
  readonly mediaSource?: (path: string) => Promise<string | null>
}
