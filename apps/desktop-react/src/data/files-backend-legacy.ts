import type { FilesBackend } from './files-backend'
import { HomePathError } from './files-backend'
import { filesPort } from './files-port'
import { readPictureViaMarkdownRpc } from './legacy-picture-source'

/**
 * **「目录」瓦与查看器的旧后端那一套**(S4-d 从 `files-source.ts` / `viewer-source.ts` / `file-peek-source.ts` /
 * `home-dir.ts` 原样搬来;接缝在 `files-backend.ts`)。冻结:只修 bug。
 *
 * 全部打在 `files` RPC 域上(经 `files-port.ts`,测试照旧在那一层换假端口),判据与搬家前逐字相同:
 *  · 「后端说 `success:false`」是**失败**而不是空目录 / 空详情 —— 回一张空表会把「没权限」画成「这里什么都没有」;
 *  · `~` 由后端的 `stat` 展开(它认识 `~` 并在 `path` 上回真路径),`listDirectory` 不认识它;
 *  · 家目录读 `GET /api/capabilities` 的 `homeDir`(不可信的客户端拿到 `null`,于是浏览器壳一个字都不缩)。
 * 改名、订目录变化这两格没有:旧端口从来没开过那两条(理由在 `files-port.ts` 文件头)。
 *
 * **读图这一格 2026-11-27 补上了**(见 `legacy-picture-source.ts`):`files` 域只读文本,
 * 但 markdown 域的 `resolveAsset` 本来就能把本机图片读成 data URL —— 借它顶上,
 * `file://` 在 dev / 浏览器壳里取不到的问题因此对**查看器与 markdown 图**同时消失。
 */
export const legacyFilesBackend: FilesBackend = {
  listDir: async (path) => {
    const port = await filesPort()
    const response = await port.listDirectory(path)
    if (!response.success) throw new Error(response.error || 'files.listDirectory 未成功')
    return response.entries ?? []
  },

  stat: async (path) => {
    const port = await filesPort()
    const response = await port.stat(path)
    if (!response.success) throw new Error(response.error || 'files.stat 未成功')
    return {
      path: response.path ?? path,
      ...(response.type ? { type: response.type } : {}),
      ...(response.size === undefined ? {} : { size: response.size }),
      ...(response.mtimeMs === undefined ? {} : { mtimeMs: response.mtimeMs }),
    }
  },

  resolveHome: async (path) => {
    const port = await filesPort()
    const stat = await port.stat(path)
    if (!stat.success || !stat.path) throw new HomePathError(stat.error)
    return stat.path
  },

  homeDir: async () => {
    const { onethingClient } = await import('../platform/connection')
    const client = await onethingClient()
    const caps = await client.capabilities()
    return caps.homeDir ?? null
  },

  /**
   * 一张图的 `src` —— 旧后端经 markdown 域的 `resolveAsset` 读成 data URL
   * (判词与失败形状在 `legacy-picture-source.ts`)。`null` = 不成,退回 `file://`。
   */
  pictureSource: readPictureViaMarkdownRpc,

  readText: async (path, maxBytes) => {
    const port = await filesPort()
    const response = await port.readContent(path, maxBytes)
    if (!response.success) return { ok: false, error: response.error }
    const content = response.content ?? ''
    return {
      ok: true,
      content,
      size: response.size ?? content.length,
      isBinary: response.isBinary,
      mtimeMs: response.mtimeMs,
    }
  },

  reveal: async (path) => {
    const port = await filesPort()
    const response = await port.reveal(path)
    if (!response.success) throw new Error(response.error || '')
  },

  save: async (path, content, expectedMtimeMs) => {
    const port = await filesPort()
    const response = await port.saveContent(path, content, expectedMtimeMs)
    if (response.success) return { ok: true, mtimeMs: response.mtimeMs }
    return { ok: false, conflict: response.conflict === true, error: response.error }
  },
}
